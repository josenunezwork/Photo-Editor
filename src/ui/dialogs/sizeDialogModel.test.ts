import { describe, expect, it } from 'vitest';

import { materializeDocumentGeometryPlan, planDocumentGeometry } from '@/lib/document/documentGeometry';
import { createBlankDocument } from '@/model/Document';

import { anchorAfterKey, canvasEdgeLines, pixelsPerUnit, readSizeEntry, resampleSentence, type SizeUnit } from './sizeDialogModel';

describe('canvasEdgeLines', () => {
  const source = { height: 1000, width: 1600 };

  it('names each edge, joining the ones that move alike', () => {
    expect(canvasEdgeLines(source, source, 'center')).toEqual([]);
    expect(canvasEdgeLines(source, { height: 1200, width: 1800 }, 'center')).toEqual(['Adds 100 px on every side']);
    expect(canvasEdgeLines(source, { height: 1200, width: 1800 }, 'top-left')).toEqual(['Adds 200 px right and bottom']);
    expect(canvasEdgeLines(source, { height: 900, width: 1920 }, 'center')).toEqual(['Adds 160 px left and right', 'Cuts 50 px top and bottom']);
  });

  it('puts an odd pixel on the side the resize does', () => {
    const before = { ...createBlankDocument(1600, 1000), guides: [{ id: 'g', orientation: 'vertical' as const, position: 100 }] };
    const plan = planDocumentGeometry(before, { anchor: 'center', height: 1000, kind: 'resize-canvas', width: 1605 });
    expect(plan.kind === 'planned' && materializeDocumentGeometryPlan(plan, before)?.guides[0]?.position).toBe(103);
    expect(canvasEdgeLines(source, { height: 1000, width: 1605 }, 'center')).toEqual(['Adds 3 px left, 2 px right']);
  });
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
