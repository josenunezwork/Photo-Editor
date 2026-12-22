import { describe, expect, it } from 'vitest';
import { setCropPlacement, setGeometryAsOnePhoto } from './setPhotoGeometry';
import { appendSetPhotoFollowUpWords, compileMeasuredDirectWordsForPhoto, compileSetPhotoOperations, setWordsReshapePhotos } from './setPhotoOperations';
import { readAskSetRequest } from './setRequestCompiler';

const SIZE = { width: 1500, height: 1000 };
const read = (words: string) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: 6 });
const draft = (words: string, size = SIZE, geometry: Parameters<typeof compileSetPhotoOperations>[0]['geometry'] = null) =>
  compileSetPhotoOperations({ intent: read(words)!, size, statistics: null, geometry });

describe('crop and straighten said of a set', () => {
  it.each([
    ['crop them all square', { leftPixels: 250, topPixels: 0, rightPixels: 250, bottomPixels: 0 }],
    ['crop these square', { leftPixels: 250, topPixels: 0, rightPixels: 250, bottomPixels: 0 }],
    ['4:5 for the marketplace', { leftPixels: 350, topPixels: 0, rightPixels: 350, bottomPixels: 0 }],
    ['crop all of these to 4:5', { leftPixels: 350, topPixels: 0, rightPixels: 350, bottomPixels: 0 }],
    ['make them 16:9', { leftPixels: 0, topPixels: 78, rightPixels: 0, bottomPixels: 78 }],
  ])('reads "%s" on this device', (words, crop) => {
    expect(read(words)).toMatchObject({ engineStepWords: null, backgroundFill: null });
    expect(draft(words)).toEqual([expect.objectContaining({ kind: 'crop', ...crop })]);
    expect(setWordsReshapePhotos(read(words)!.directAdjustmentWords!)).toBe(true);
  });

  it.each(['straighten these', 'straighten them all', 'straighten all the photos', 'level the horizons', 'straighten these photos'])(
    'turns each photo by its own line for "%s"', words => {
      expect(read(words)).toMatchObject({ engineStepWords: null, summaryLabel: 'straighten' });
      expect(draft(words, SIZE, { subjectBounds: null, straighten: { confident: true, angleMillidegrees: 1250 } }))
        .toEqual([{ kind: 'straighten', angleMillidegrees: 1250 }]);
      expect(draft(words, SIZE, { subjectBounds: null, straighten: { confident: false } })).toEqual([]);
      expect(draft(words, SIZE, { subjectBounds: null, straighten: { confident: true, angleMillidegrees: 0 } })).toEqual([]);
    });

  it('leaves a request that needs the engine exactly as it read before', () => {
    for (const words of ['crop them all square and remove the logo', 'straighten these and remove the logo']) {
      const intent = read(words)!;
      expect(intent.engineStepWords).toContain('remove the logo');
      expect(intent.engineStepWords).toMatch(/square|straighten/u);
    }
  });

  it('makes no change on a photo already that shape', () => {
    expect(draft('crop them all square', { width: 900, height: 900 })).toEqual([]);
    expect(draft('4:5 for the marketplace', { width: 800, height: 1000 })).toEqual([]);
  });

  it('centers on the product as far as the photo reaches', () => {
    const at = (x: number, width = 300) => ({ subjectBounds: { x, y: 300, width, height: 400 }, straighten: null });
    expect(draft('crop them all square', SIZE, at(700))[0]).toMatchObject({ leftPixels: 350, rightPixels: 150 });
    expect(draft('crop them all square', SIZE, at(1150))[0]).toMatchObject({ leftPixels: 500, rightPixels: 0 });
    const placed = (x: number, width?: number) => setCropPlacement(draft('crop them all square', SIZE, at(x, width)), SIZE, at(x, width).subjectBounds);
    expect(placed(700)).toBe('product');
    expect(placed(50, 1400)).toBe('product-cut');
    expect(setCropPlacement(draft('crop them all square'), SIZE, null)).toBe('center');
    expect(setCropPlacement([], SIZE, null)).toBeNull();
  });

  it('steps the crop the draft has, and keeps it through an adjustment', () => {
    const square = draft('crop them all square');
    const tighter = appendSetPhotoFollowUpWords(square, 'tighter', SIZE, null)[0]!;
    if (tighter.kind !== 'crop') throw new Error('no crop');
    const w = SIZE.width - tighter.leftPixels - tighter.rightPixels, h = SIZE.height - tighter.topPixels - tighter.bottomPixels;
    expect(w).toBe(h);
    expect(w).toBeLessThan(1000);
    expect(appendSetPhotoFollowUpWords(square, 'warmer', SIZE, null).map(op => op.kind)).toEqual(['crop', 'temperature']);
  });

  it('never carries another photo\'s crop with its look', () => {
    const crop = compileMeasuredDirectWordsForPhoto('crop square', SIZE, null);
    const intent = { ...read('make them warmer')!, directAdjustmentWords: null, reusedOperations: [...crop, { kind: 'exposure' as const, exposureMilliEv: 300 }] };
    expect(compileSetPhotoOperations({ intent, size: SIZE, statistics: null }).map(op => op.kind)).toEqual(['exposure']);
  });

  it('leaves words that ask for neither alone', () => {
    for (const words of ['warmer', 'crop out the sign', 'brighten all of these']) expect(setGeometryAsOnePhoto(words)).toBe(words);
  });
});
