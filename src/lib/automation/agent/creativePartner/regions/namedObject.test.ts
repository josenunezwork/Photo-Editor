import { describe, expect, it } from 'vitest';
import { readCreativeAssignmentTargetPartV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { EVERYDAY_OBJECT_WORDS, namedObjectFitV1, readNamedObjectRequestV1 } from './namedObject';
import { PART_NOUN } from './subjectRecolor';
import { readSubjectBackgroundRequest } from './subjectBackgroundRequest';

describe('readNamedObjectRequestV1', () => {
  it('reads one plain change to one everyday object as a change to the main product', () => {
    expect(readNamedObjectRequestV1('Make the red mug blue.')).toMatchObject({ noun: 'mug', wording: 'make the red product blue', source: expect.any(Array), recolor: { destinationText: 'blue', namesPart: false } });
    expect(readNamedObjectRequestV1('please recolor my coffee mug to forest green')).toMatchObject({ noun: 'mug', source: null, recolor: { source: null, destinationText: 'forest green' } });
    // A white finish has no hue to match: it is checked on the photo and left out of the edit's words.
    expect(readNamedObjectRequestV1('make the white vase navy')).toMatchObject({ wording: 'make the product navy', source: [255, 255, 255] });
    expect(readNamedObjectRequestV1('darken the wooden chair a bit')).toMatchObject({ noun: 'chair', wording: 'darken the product a bit', recolor: null });
    expect(readNamedObjectRequestV1('make the sofa slightly brighter')).toMatchObject({ noun: 'sofa', wording: 'make the product slightly brighter', recolor: null });
  });

  it.each([
    'make the mug red and blue', 'make the mug blue but not the handle', 'make the mug blue, keep the handle silver', 'make the mug lid blue', 'make the left mug blue',
    'brighten the matte vase', 'brighten the strong mug', 'brighten the mug a lot', 'brighten the mug and add a plant', 'make the mugs blue', 'make a mug blue', 'make mug blue',
    'make the table blue', 'make the shirt blue', 'make the clear vase blue', 'make the bottle blue', 'make the photo of the mug blue', 'make the mug amazing', 'make the mug blue and warmer', '',
  ])('leaves %s to its ordinary reading', words => {
    expect(readNamedObjectRequestV1(words)).toBeNull();
  });

  it('never takes over words the ordinary reader already serves', () => {
    for (const words of ['make the bottle blue', 'brighten the product', 'warm the shoe', 'make the background blue', 'make the mug blue', 'warm the lamp']) {
      expect(readNamedObjectRequestV1(words) !== null && readSubjectBackgroundRequest(words, 'local') !== null, words).toBe(false);
    }
  });
});

it('reads a word that is also a part of a product as the part, never as the whole product', () => {
  // "make the cushion blue" recoloured a whole chair while both lists held the word.
  expect(readSubjectBackgroundRequest('make the cushion blue', 'local')?.[0]?.recolor?.namesPart).toBe(true);
  expect(readNamedObjectRequestV1('make the cushion blue')).toBeNull();
  expect(EVERYDAY_OBJECT_WORDS.filter(word => PART_NOUN.test(word) || readCreativeAssignmentTargetPartV1(`brighten the ${word}`) !== null)).toEqual([]);
});

describe('namedObjectFitV1', () => {
  const width = 200, height = 150;
  type Box = readonly [left: number, top: number, right: number, bottom: number];
  const fit = (words: string, objects: readonly (readonly [Box, readonly [number, number, number]])[], backdrop: (x: number, y: number) => number = () => 240, found = 1) => {
    const data = new Uint8Array(width * height * 4), subject = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = objects.findIndex(([[left, top, right, bottom]]) => x >= left && x < right && y >= top && y < bottom);
      const shade = backdrop(x, y);
      data.set([...(at < 0 ? [shade, shade, shade] : objects[at]![1]), 255], (y * width + x) * 4);
      if (at >= 0 && at < found) subject[y * width + x] = 255;
    }
    return namedObjectFitV1({ request: readNamedObjectRequestV1(words)!, sample: { width, height, data }, subject, width, height });
  };
  const RED = [180, 40, 40] as const, GREEN = [40, 140, 60] as const, WHITE = [225, 222, 215] as const, BLACK = [3, 3, 3] as const;
  const BIG: Box = [40, 20, 90, 130], SMALL: Box = [140, 110, 154, 126];

  it('sees a second, much smaller object the cutout left out, on a plain, a shaded and a two-tone backdrop', () => {
    const shaded = (x: number, y: number) => 235 - y * 0.5 - x * 0.08, floor = (_x: number, y: number) => y < 90 ? 235 : 190;
    for (const backdrop of [undefined, shaded, floor]) {
      expect(fit('make the mug blue', [[BIG, GREEN], [SMALL, RED]], backdrop)).toBe('several');
      expect(fit('make the mug blue', [[BIG, GREEN]], backdrop)).toBe('unknown');
    }
    expect(fit('brighten the mug', [[BIG, GREEN], [SMALL, RED]], undefined, 2)).toBe('several');
  });

  it('still counts two objects when the cutout joins them', () => {
    const data = new Uint8Array(100 * 60 * 4), subject = new Uint8Array(100 * 60);
    for (let y = 0; y < 60; y++) for (let x = 0; x < 100; x++) {
      const bottle = x >= 20 && x < 40 && y >= 12 && y < 52, mug = x >= 70 && x < 84 && y >= 38 && y < 52;
      data.set([...(bottle ? [53, 160, 83] : mug ? [214, 46, 36] : [230, 227, 221]), 255], (y * 100 + x) * 4);
      if (bottle || mug || y === 50 && x >= 40 && x < 70) subject[y * 100 + x] = 255;
    }
    for (const words of ['make the mug orange', 'brighten the mug']) {
      expect(namedObjectFitV1({ request: readNamedObjectRequestV1(words)!, sample: { width: 100, height: 60, data }, subject, width: 100, height: 60 }), words).toBe('several');
    }
  });

  it('checks the colour the words give, and that a look can show', () => {
    expect(fit('make the red mug blue', [[BIG, RED]])).toBe('unknown');
    expect(fit('make the red mug blue', [[BIG, GREEN]])).toBe('other-colour');
    expect(fit('make the white mug blue', [[BIG, WHITE]], () => 150)).toBe('unknown');
    expect(fit('make the white mug blue', [[BIG, RED]])).toBe('other-colour');
    expect(fit('darken the black mug', [[BIG, BLACK]])).toBe('no-change');
  });

  it('does not count a busy scene as several objects, and says it cannot tell', () => {
    expect(fit('darken the sofa', [[BIG, GREEN]], (x, y) => (Math.floor(x / 9) * 37 + Math.floor(y / 7) * 53) % 200 + 30)).toBe('unknown');
  });
});
