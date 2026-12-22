import { describe, expect, it } from 'vitest';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { askNamesUnreadObjectV1, askOnDeviceServesV1 } from './askOnDevice';

const photo = { documentId: 'document-1', width: 1200, height: 800 } as const;
const read = (words: string) => readSubjectBackgroundRequest(words, 'local');

/** Everyday things a shop photo shows. */
const PRODUCTS = [
  'product', 'item', 'mug', 'cup', 'teapot', 'kettle', 'jar', 'bowl', 'vase', 'candle', 'lamp', 'lantern', 'clock', 'pillow',
  'chair', 'armchair', 'stool', 'sofa', 'couch', 'bench', 'box', 'package', 'basket', 'book', 'notebook', 'pen', 'phone',
  'laptop', 'camera', 'headphones', 'speaker', 'keyboard', 'toy', 'doll', 'ball', 'guitar', 'bike', 'helmet', 'umbrella',
  'wallet', 'purse', 'suitcase', 'sandals', 'ring', 'necklace', 'bottle', 'shoe', 'locker',
];

describe('a named product is edited on the device', () => {
  it.each([
    ['make the X brighter', 'exposure'], ['brighten the X', 'exposure'], ['make the X warmer', 'temperature'],
    ['make the X a bit cooler', 'temperature'], ['sharpen the X', 'sharpen'], ['make the red X brighter', 'exposure'],
  ])('%s', (template, kind) => {
    const missed = PRODUCTS.filter(noun => {
      const requests = read(template.replace('X', noun));
      return requests?.length !== 1 || requests[0]!.target !== 'subject' || requests[0]!.operations[0]?.kind !== kind;
    });
    expect(missed).toEqual([]);
  });

  it.each(['make the X blue', 'make the red X blue', 'recolor the X to blue'])('%s', template => {
    const missed = PRODUCTS.filter(noun => {
      const recolor = read(template.replace('X', noun))?.[0]?.recolor;
      return recolor?.destinationText !== 'blue' || recolor.namesPart || (recolor.source !== null) !== template.includes('red X');
    });
    expect(missed).toEqual([]);
  });

  it('reads what the product is made of or for, and never takes it for its colour', () => {
    expect(read('make the coffee mug blue')?.[0]?.recolor).toMatchObject({ namesPart: false, source: null });
    expect(read('make the red coffee mug blue')?.[0]?.recolor).toMatchObject({ namesPart: false, source: [0, expect.any(Number), expect.any(Number)] });
    expect(read('sharpen the wooden chair a little')?.[0]).toMatchObject({ target: 'subject', operations: [{ kind: 'sharpen', scalePermille: 300 }] });
    // One of several still needs the person's mark.
    expect(read('make the left mug blue')?.[0]?.recolor?.namesPart).toBe(true);
    expect(read('make the left mug brighter')).toBeNull();
  });

  it('never takes a part of the photo, a surface or clothing for the product', () => {
    for (const noun of ['sky', 'shadows', 'highlights', 'colors', 'lighting', 'photo', 'image', 'whole photo', 'room', 'table', 'wall', 'shirt', 'dress', 'jacket', 'eyes', 'hair']) {
      for (const template of ['make the X brighter', 'brighten the X', 'make the X warmer', 'make the X cooler', 'sharpen the X', 'make the X blue']) {
        // "Make the colors blue" already means the product's own colour ("change the colour to blue").
        if (noun === 'colors' && template.endsWith('blue')) continue;
        expect(read(template.replace('X', noun))?.some(request => request.target === 'subject') ?? false, template.replace('X', noun)).toBe(false);
      }
    }
    // A portrait is the photo itself; its sharpening stays a whole-photo edit.
    expect(read('sharpen the portrait')).toBeNull();
  });
});

describe('askNamesUnreadObjectV1', () => {
  it('knows a clear change to an object the device cannot name', () => {
    for (const words of ['make the spatula blue', 'Make the wooden spatula brighter.', 'please sharpen the old garden gnome', 'make my sweater a bit warmer', 'make the spatula darker']) {
      expect(askNamesUnreadObjectV1(words), words).toBe(true);
      // It stays Ask's own question: nothing here may route the words to the engine.
      expect(askOnDeviceServesV1(words, photo), words).toBe(true);
    }
  });

  it('is false for an unclear change, a served request, and words about the photo', () => {
    for (const words of ['make it amazing', 'make the spatula amazing', 'make the mug blue', 'make it blue', 'warmer', 'make the photo brighter',
      'make the colors warmer', 'make the lighting warmer', 'make the shadows blue', 'sharpen the eyes', 'make the tones cooler', '']) {
      expect(askNamesUnreadObjectV1(words), words).toBe(false);
    }
  });
});
