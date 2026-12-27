import { describe, expect, it } from 'vitest';
import { readCreativeAssignmentTargetPartV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentFallbackHintV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { repairAskSpellingV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';
import { EVERYDAY_OBJECT_WORDS, namedObjectFitV1, namedProductLooksLikePersonV1, namedThingV1, readNamedObjectRequestV1 } from './namedObject';
import { SUBJECT_NOUN_RE, SUBJECT_PRODUCT_NOUN_SOURCE } from './subjectNouns';
import { SUBJECT_PHRASE_V1 } from './subjectPhrase';
import { PART_NOUN } from './subjectRecolor';
import { readSubjectBackgroundRequest } from './subjectBackgroundRequest';

describe('readNamedObjectRequestV1', () => {
  it('reads one plain change to one everyday object as a change to the main product', () => {
    expect(readNamedObjectRequestV1('Make the red chair blue.')).toMatchObject({ noun: 'chair', wording: 'make the red product blue', source: expect.any(Array), recolor: { destinationText: 'blue', namesPart: false } });
    expect(readNamedObjectRequestV1('please recolor my coffee teacup to forest green')).toMatchObject({ noun: 'teacup', source: null, recolor: { source: null, destinationText: 'forest green' } });
    // A white finish has no hue to match: it is checked on the photo and left out of the edit's words.
    expect(readNamedObjectRequestV1('make the white bowl navy')).toMatchObject({ wording: 'make the product navy', source: [255, 255, 255] });
    expect(readNamedObjectRequestV1('darken the wooden chair a bit')).toMatchObject({ noun: 'chair', wording: 'darken the product a bit', recolor: null });
    expect(readNamedObjectRequestV1('make the sofa slightly brighter')).toMatchObject({ noun: 'sofa', wording: 'make the product slightly brighter', recolor: null });
    expect(readNamedObjectRequestV1('make the basket pop')).toMatchObject({ noun: 'basket', wording: 'make the product pop', source: null, recolor: null });
    expect(readNamedObjectRequestV1('make the basket pop more')).toMatchObject({ noun: 'basket', wording: 'make the product pop', source: null, recolor: null });
    expect(readNamedObjectRequestV1('make the basket stand out')).toMatchObject({ noun: 'basket', wording: 'make the product pop', source: null, recolor: null });
    expect(readSubjectBackgroundRequest('make the product pop more', 'local')).toEqual(readSubjectBackgroundRequest('make the product pop', 'local'));
    expect(readSubjectBackgroundRequest('make the mug pop more', 'local')).toEqual(readSubjectBackgroundRequest('make the mug pop', 'local'));
  });

  it('reads added everyday nouns across all groups and two-word names', () => {
    for (const noun of ['bucket', 'pan', 'flowerpot', 'kennel', 'cake', 'briefcase', 'tablet', 'teddy', 'piano', 'truck']) {
      expect(readNamedObjectRequestV1(`make the ${noun} blue`), noun).toMatchObject({ noun, wording: 'make the product blue', source: null, recolor: { destinationText: 'blue', namesPart: false } });
      expect(readNamedObjectRequestV1(`darken the ${noun}`), noun).toMatchObject({ noun, wording: 'darken the product', source: null, recolor: null });
    }
    expect(readNamedObjectRequestV1('make the frying pan blue')).toMatchObject({ noun: 'pan', wording: 'make the product blue', source: null, recolor: { destinationText: 'blue' } });
    expect(readNamedObjectRequestV1('darken the frying pan')).toMatchObject({ noun: 'pan', wording: 'darken the product', recolor: null });
    expect(readNamedObjectRequestV1('make the rocking chair blue')).toMatchObject({ noun: 'chair', wording: 'make the product blue', source: null });
    expect(readNamedObjectRequestV1('make the ice bucket blue')).toMatchObject({ noun: 'bucket', wording: 'make the product blue', source: null });
    expect(readNamedObjectRequestV1('make the flowerpot pop')).toMatchObject({ noun: 'flowerpot', wording: 'make the product pop', source: null, recolor: null });
    for (const noun of ['trash can', 'watering can', 'bird feeder', 'fish tank', 'washing machine', 'coffee machine', 'coffee maker', 'cutting board', 'record player', 'teddy bear']) {
      expect(readNamedObjectRequestV1(`make the ${noun} blue`), noun).toMatchObject({ noun, wording: 'make the product blue', source: null, recolor: { destinationText: 'blue', namesPart: false } });
      expect(readNamedObjectRequestV1(`darken the ${noun}`), noun).toMatchObject({ noun, wording: 'darken the product', source: null, recolor: null });
    }
    expect(readNamedObjectRequestV1('make the red trash can blue')).toMatchObject({ noun: 'trash can', wording: 'make the red product blue', source: expect.any(Array) });
    expect(readNamedObjectRequestV1('make the brown teddy bear blue')).toMatchObject({ noun: 'teddy bear', wording: 'make the brown product blue', source: expect.any(Array) });
  });

  it.each([
    'make the chair red and blue', 'make the chair blue but not the handle', 'make the chair blue, keep the handle silver', 'make the bowl lid blue', 'make the left chair blue',
    'brighten the matte bowl', 'brighten the strong chair', 'brighten the chair a lot', 'brighten the chair and add a plant', 'make the chairs blue', 'make a chair blue', 'make chair blue',
    'make the table blue', 'make the shirt blue', 'make the clear bowl blue', 'make the bottle blue', 'make the mug blue', 'make the photo of the chair blue', 'make the chair amazing', 'make the chair blue and warmer',
    'make the orange brighter', 'make the buckets blue', 'make the can blue', 'make the iron blue', 'make the badge blue', 'make the couch blue', '',
  ])('leaves %s to its ordinary reading', words => {
    expect(readNamedObjectRequestV1(words)).toBeNull();
  });

  it('never takes over words the ordinary reader already serves', () => {
    for (const words of ['make the bottle blue', 'brighten the product', 'warm the shoe', 'make the background blue', 'make the mug blue', 'warm the lamp', 'darken the vase']) {
      expect(readNamedObjectRequestV1(words) !== null && readSubjectBackgroundRequest(words, 'local') !== null, words).toBe(false);
    }
  });

  it('shares no word with main’s subject noun list, mark-removal nouns, reserved phrases or spelling repairs', () => {
    const mainProduct = new RegExp(`^(?:${SUBJECT_PRODUCT_NOUN_SOURCE})$`, 'u');
    const subjectPhrase = new RegExp(`^${SUBJECT_PHRASE_V1}$`, 'u');
    expect(EVERYDAY_OBJECT_WORDS.filter(word => mainProduct.test(word) || SUBJECT_NOUN_RE.test(word)
      || !subjectPhrase.test(`the ${word}`)
      || readMarkRemovalRequest(`remove the ${word}`) !== null
      || repairAskSpellingV1(`make the ${word} blue`).repairs.length > 0
      || readSubjectBackgroundRequest(`make the ${word} blue`, 'local') !== null
      || readSubjectBackgroundRequest(`brighten the ${word}`, 'local') !== null)).toEqual([]);
  });

  it('names main’s and everyday objects when Ask needs a click, never background or generic product requests', () => {
    expect(namedThingV1('make the mug blue')).toBe('mug');
    expect(namedThingV1('brighten the vase')).toBe('vase');
    expect(namedThingV1('make the chair blue')).toBe('chair');
    expect(namedThingV1('place the lockers on white')).toBeNull();
    expect(namedThingV1('brighten the product')).toBeNull();
    expect(describeCreativeAssignmentFallbackHintV1([{ support: 'needs-target', wording: 'make the mug blue' }]).text).toBe('Click the mug you want to change.');
    expect(describeCreativeAssignmentFallbackHintV1([{ support: 'needs-target', wording: 'place the lockers on white' }]).text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmSubject);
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
      expect(fit('make the chair blue', [[BIG, GREEN], [SMALL, RED]], backdrop)).toBe('several');
      expect(fit('make the chair blue', [[BIG, GREEN]], backdrop)).toBe('unknown');
    }
    expect(fit('brighten the chair', [[BIG, GREEN], [SMALL, RED]], undefined, 2)).toBe('several');
  });

  it('still counts two objects when the cutout joins them', () => {
    const data = new Uint8Array(100 * 60 * 4), subject = new Uint8Array(100 * 60);
    for (let y = 0; y < 60; y++) for (let x = 0; x < 100; x++) {
      const bottle = x >= 20 && x < 40 && y >= 12 && y < 52, bowl = x >= 70 && x < 84 && y >= 38 && y < 52;
      data.set([...(bottle ? [53, 160, 83] : bowl ? [214, 46, 36] : [230, 227, 221]), 255], (y * 100 + x) * 4);
      if (bottle || bowl || y === 50 && x >= 40 && x < 70) subject[y * 100 + x] = 255;
    }
    for (const words of ['make the bowl orange', 'brighten the bowl']) {
      expect(namedObjectFitV1({ request: readNamedObjectRequestV1(words)!, sample: { width: 100, height: 60, data }, subject, width: 100, height: 60 }), words).toBe('several');
    }
  });

  it('checks the colour the words give, and that a look can show', () => {
    const PURE_WHITE = [250, 250, 250] as const;
    expect(fit('make the red chair blue', [[BIG, RED]])).toBe('unknown');
    expect(fit('make the red chair blue', [[BIG, GREEN]])).toBe('other-colour');
    expect(fit('make the white bowl blue', [[BIG, WHITE]], () => 150)).toBe('unknown');
    expect(fit('make the white bowl blue', [[BIG, RED]])).toBe('other-colour');
    expect(fit('darken the black phone', [[BIG, BLACK]])).toBe('no-change');
    expect(fit('brighten the white bowl', [[BIG, PURE_WHITE]], () => 150)).toBe('no-change');
    expect(fit('warm the clock', [[BIG, PURE_WHITE]], () => 150)).toBe('unknown');
    expect(fit('darken the white bowl', [[BIG, PURE_WHITE]], () => 150)).toBe('unknown');
  });

  it('asks when the backdrop cannot be read', () => {
    expect(fit('darken the sofa', [[BIG, GREEN]], (x, y) => (Math.floor(x / 9) * 37 + Math.floor(y / 7) * 53) % 200 + 30)).toBe('busy-backdrop');
  });

  it('keeps a single mug with handle, chair with legs, glasses and scissors as one object', () => {
    const rect = (x: number, y: number, l: number, t: number, r: number, b: number) => x >= l && x < r && y >= t && y < b;
    const ell = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
    const fitShape = (words: string, shape: (x: number, y: number) => boolean) => {
      const data = new Uint8Array(width * height * 4), subject = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const on = shape(x, y);
        data.set([...(on ? GREEN : [240, 240, 240]), 255], (y * width + x) * 4);
        if (on) subject[y * width + x] = 255;
      }
      return namedObjectFitV1({ request: readNamedObjectRequestV1(words)!, sample: { width, height, data }, subject, width, height });
    };
    const mug = (x: number, y: number) => rect(x, y, 60, 35, 115, 115) || (ell(x, y, 115, 75, 22, 24) && !ell(x, y, 115, 75, 15, 17) && x >= 115);
    const chair = (x: number, y: number) => rect(x, y, 65, 20, 135, 50) || rect(x, y, 65, 50, 71, 78) || rect(x, y, 129, 50, 135, 78)
      || rect(x, y, 60, 78, 140, 92) || rect(x, y, 63, 92, 70, 138) || rect(x, y, 130, 92, 137, 138);
    const glasses = (x: number, y: number) => ell(x, y, 60, 75, 26, 21) || ell(x, y, 140, 75, 26, 21) || rect(x, y, 82, 62, 118, 68);
    const scissors = (x: number, y: number) => ell(x, y, 52, 58, 22, 14) || ell(x, y, 52, 92, 22, 14)
      || rect(x, y, 70, 62, 96, 69) || rect(x, y, 70, 81, 96, 88) || rect(x, y, 92, 66, 112, 84)
      || (x >= 112 && x < 175 && Math.abs(y - 75) <= 9 * (1 - (x - 112) / 65));
    for (const [words, shape] of [['make the bowl blue', mug], ['darken the chair', chair], ['make the clock blue', glasses], ['make the phone blue', scissors]] as const) {
      expect(fitShape(words, shape), words).toBe('unknown');
    }
  });
});

describe('namedProductLooksLikePersonV1', () => {
  it('never mistakes a thin horizontal blue pen with no skin pixels for a person', () => {
    const w = 60, h = 40;
    const data = new Uint8Array(w * h * 4), product = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, inPen = x >= 44 && x < 58 && y >= 20 && y < 22;
      data.set([...(inPen ? [30, 80, 210] : [238, 238, 238]), 255], i * 4);
      if (inPen) product[i] = 1;
    }
    expect(namedProductLooksLikePersonV1({ width: w, height: h, data }, product)).toBe(false);
  });
});
