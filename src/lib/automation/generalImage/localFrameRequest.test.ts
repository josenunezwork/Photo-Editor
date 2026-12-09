import { describe, expect, it } from 'vitest';
import { localResizeDimensions, readLocalFrameRequest, readLocalResizeRequest } from './localFrameRequest';

const landscape = { width: 3000, height: 2000 };
const portrait = { width: 1500, height: 2400 };
type Pair = readonly [number, number];

function dimensions(goal: string, native: { width: number; height: number }): Pair | null {
  const request = readLocalResizeRequest(goal);
  const size = request && localResizeDimensions(request, native);
  return size ? [size.width, size.height] : null;
}

// Each new form, with and without "please", units, the whole-photo subject and a trailing full stop.
const positive: readonly (readonly [string, Pair, Pair])[] = [
  ['resize to 800 px wide', [800, 533], [800, 1280]],
  ['Please resize to 800 px wide.', [800, 533], [800, 1280]],
  ['resize it to 800 pixels wide', [800, 533], [800, 1280]],
  ['make it 800 wide', [800, 533], [800, 1280]],
  ['scale the photo to a width of 800', [800, 533], [800, 1280]],
  ['resize the image width to 800 px', [800, 533], [800, 1280]],
  ['resize so the width is 800 px', [800, 533], [800, 1280]],
  ['resize to 800 px in width', [800, 533], [800, 1280]],
  ['please make the picture 800 px across.', [800, 533], [800, 1280]],
  ['resize to 1200 pixels tall', [1800, 1200], [750, 1200]],
  ['Please make it 1200 pixels tall.', [1800, 1200], [750, 1200]],
  ['resize to 1200 px high', [1800, 1200], [750, 1200]],
  ['scale it to a height of 1200', [1800, 1200], [750, 1200]],
  ['resize so that the height is 1200 px', [1800, 1200], [750, 1200]],
  ['shrink this photo to 1200 tall', [1800, 1200], [750, 1200]],
  ['resize to 50%', [1500, 1000], [750, 1200]],
  ['Please scale to 50%.', [1500, 1000], [750, 1200]],
  ['scale the image to 50 percent', [1500, 1000], [750, 1200]],
  ['reduce it to 25% of its original size', [750, 500], [375, 600]],
  ['resize to 40 per cent', [1200, 800], [600, 960]],
  ['resize to half size', [1500, 1000], [750, 1200]],
  ['Please resize it to half size.', [1500, 1000], [750, 1200]],
  ['scale it by half', [1500, 1000], [750, 1200]],
  ['make it half the size', [1500, 1000], [750, 1200]],
  ['reduce the photo to a quarter', [750, 500], [375, 600]],
  ['downsize to one third of the original size', [1000, 667], [500, 800]],
  ['shrink the image to a quarter size.', [750, 500], [375, 600]],
  ['fit within 1200x1200', [1200, 800], [750, 1200]],
  ['Please fit within 1200 × 1200 px.', [1200, 800], [750, 1200]],
  ['fit it within 1000x1000', [1000, 667], [625, 1000]],
  ['fit the photo within 1200 x 900.', [1200, 800], [563, 900]],
  ['resize to fit within 1200x1200', [1200, 800], [750, 1200]],
  ['resize the image to fit within 2000 × 1000', [1500, 1000], [625, 1000]],
  ['resize to 800 px wide while keeping the aspect ratio', [800, 533], [800, 1280]],
  ['scale to 50% and keep the proportions', [1500, 1000], [750, 1200]],
];

describe('readLocalResizeRequest new phrasings', () => {
  it.each(positive)('%s', (goal, wide, tall) => {
    expect(dimensions(goal, landscape)).toEqual(wide);
    expect(dimensions(goal, portrait)).toEqual(tall);
    // A standalone resize never reaches the framing route.
    expect(readLocalFrameRequest(goal)).toBeNull();
  });
});

// Each stays off the local resize route: enlargements, named parts, other verbs, extra clauses, non-size phrases.
const negative = [
  'resize to 4000 px wide',
  'make it 3000 pixels tall',
  'scale to 150%',
  'resize to 100%',
  'resize to 0%',
  'resize the logo to 50%',
  'make the product 800 px wide',
  'fit the product within 800x800',
  'crop to 800 wide',
  'resize to 800 wide with a white background',
  'resize to 800 px wide and center the product',
  '50% brighter',
  'make it half as bright',
  'reduce the brightness to 50%',
  'reduce by 25%',
  'scale by a quarter',
  'make it 50% smaller',
  '800',
  '50%',
  'resize',
];

describe('readLocalResizeRequest negatives', () => {
  it.each(negative)('%s', goal => {
    const request = readLocalResizeRequest(goal);
    expect(request && (localResizeDimensions(request, landscape) ?? localResizeDimensions(request, portrait))).toBeNull();
  });

  it('keeps named parts, other verbs and extra clauses unparsed', () => {
    for (const goal of negative.slice(5)) expect(readLocalResizeRequest(goal)).toBeNull();
  });
});

// Every phrasing main accepts (from the local-frame controller and runner tests) returns the same object.
const regression: readonly (readonly [string, ReturnType<typeof readLocalResizeRequest>, boolean])[] = [
  ['Resize to 200 × 200', { kind: 'exact', size: { width: 200, height: 200 } }, false],
  ['Resize to 200 × 199', { kind: 'exact', size: { width: 200, height: 199 } }, false],
  ['Resize the photo so the long edge is 200 px', { kind: 'long-edge', length: 200 }, false],
  ['Fit within 200 × 190 px while preserving the aspect ratio', { kind: 'fit', size: { width: 200, height: 190 } }, false],
  ['Resize the long edge to 200 px', { kind: 'long-edge', length: 200 }, false],
  ['Resize to 120 × 120. Keep the original aspect ratio.', { kind: 'exact', size: { width: 120, height: 120 } }, false],
  ['Resize to 130 × 90', { kind: 'exact', size: { width: 130, height: 90 } }, false],
  ['resize to 1600 on the long edge', { kind: 'long-edge', length: 1600 }, false],
  ['scale it to a longest side of 1600 pixels', { kind: 'long-edge', length: 1600 }, false],
  ['Center the product. Resize to 240 × 200 px with 20 px margins.', null, true],
  ['Resize to 180 × 140 px with 20 px margins. Replace the background with pure white.', null, true],
  ['Center the product. Resize to 2000 × 2000.', null, true],
  ['Make it 260 × 260 on white.', null, true],
  ['Make it a 4:5 portrait. Center the product.', null, true],
  ['Make it a 4:5 portrait. Remove the badge.', null, false],
  ['Extend the background to fill a square.', null, true],
  ['Make it 2000 × 2000 on white.', null, true],
  ['Make it 300 × 300 on white with 10% margins.', null, true],
  ['Replace the background with light gray.', null, true],
  ['Extend the background to fill a square. Make it 200 × 200.', null, true],
  ['Resize to 1600 × 800 with 10% margins on each end of its longest side.', null, true],
  ['fit into 1200x800', null, true],
];

describe('readLocalResizeRequest regression', () => {
  it.each(regression)('%s', (goal, expected, framed) => {
    expect(readLocalResizeRequest(goal)).toEqual(expected);
    expect(readLocalFrameRequest(goal) !== null).toBe(framed);
  });

  it('still refuses an exact size off the photo ratio', () => {
    expect(localResizeDimensions({ kind: 'exact', size: { width: 130, height: 90 } }, landscape)).toBeNull();
  });
});
