import { describe, expect, it } from 'vitest';
import { autoCorrectionKind } from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { canDraftCreativeAssignmentInRegionV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { withExposureEvidence } from '@/lib/automation/agent/creativePartner/photoStatisticsExposure';
import { repairAskSpellingV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';
import { EVERYDAY_OBJECT_WORDS } from '@/lib/automation/agent/creativePartner/regions/namedObject';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { askEngineOpenLabel, askEngineOpenTarget } from './askEngineOpenRoute';
import { askClarificationOptions } from './askExperienceHelpers';
import { askNamesUnreadObjectV1, askOnDeviceGraphV1, askOnDeviceServesV1 } from './askOnDevice';

const photo = { documentId: 'document-1', width: 1200, height: 800 } as const;
const size = { width: 1200, height: 800 } as const;

/** Everyday things a photo shows. Ask knows some of them by name; the rest prove the rule does not depend on the list. */
const NOUNS = [
  'teacup', 'jug', 'tumbler', 'flask', 'bowl', 'lantern', 'clock',
  'pillow', 'chair', 'armchair', 'stool', 'sofa', 'bench', 'package', 'basket', 'crate', 'book', 'notebook', 'pen', 'pencil',
  'phone', 'laptop', 'camera', 'headphones', 'earbuds', 'speaker', 'keyboard', 'toaster', 'blender', 'toy', 'doll', 'ball', 'guitar',
  'bike', 'bicycle', 'ring', 'necklace', 'bracelet', 'earrings', 'perfume', 'lipstick', 'soap', 'sandals', 'slippers', 'trainers',
  'wallet', 'purse', 'suitcase', 'umbrella', 'helmet', 'table', 'gnome',
  'bucket', 'pan', 'flowerpot', 'kennel', 'cake', 'briefcase', 'tablet', 'teddy', 'piano', 'truck',
  'trash can', 'watering can', 'teddy bear', 'frying pan',
];
/** A word no list holds, so what Ask does with it is what it did before it knew any everyday product. */
const UNLISTED = 'trowel';
const TEMPLATES = [
  'brighten the X', 'darken my X', 'make the X brighter', 'make the X blue', 'make the red X blue', 'make the X red', 'turn the X navy',
  'warm the X', 'make the X warmer', 'make the X a bit cooler', 'make the X pop', 'make the X pop more', 'make the X stand out',
  'sharpen the X', 'blur the X', 'crop to the X', 'remove the X',
  // Adjectives and look words before the name.
  ...['matte', 'strong', 'old', 'vintage', 'soft', 'dramatic', 'coffee', 'wooden', 'red', 'big', 'left', 'whole']
    .flatMap(word => [`brighten the ${word} X`, `make the ${word} X brighter`, `make the ${word} X blue`]),
  'brighten the X a little', 'brighten the X a lot', 'darken the X much', 'brighten the X overall', 'brighten the X rack', 'darken the X case',
  // Something left out.
  'make the X blue but not the handle', 'brighten the X except the lid', 'brighten the X, but keep the label unchanged',
  'brighten the X a lot, but keep the label unchanged', 'brighten the X rack, but keep the label unchanged', 'darken it but not the X',
  'make everything but the X warmer', 'brighten the X without changing the background',
  // A second part.
  'make the X red and blue', 'brighten the X and add a plant', 'brighten the old X and add a plant', 'darken the X case and add a plant',
  'make the X blue and warmer', 'brighten the X, then crop to a square', 'make the X blue and the background white', 'warm the X and the wall',
];
/** The words with the name taken out, so two objects' readings can be compared. */
const plain = (value: unknown, noun: string) => (JSON.stringify(value) ?? 'null').replaceAll(new RegExp(`\\b${noun}\\b`, 'gu'), 'X');

describe('knowing more names never sends more away', () => {
  it.each(TEMPLATES)('%s', template => {
    const control = askOnDeviceServesV1(template.replace('X', UNLISTED), photo);
    const lost = NOUNS.filter(noun => control && !askOnDeviceServesV1(template.replace('X', noun), photo));
    expect(lost).toEqual([]);
  });

  it('keeps the requests two reviews saw leave the device', () => {
    for (const words of ['brighten the matte bowl', 'brighten the strong chair', 'make it a couch vintage', 'brighten the chair a lot, but keep the label unchanged',
      'brighten the old clock and add a plant', 'brighten the bike rack, but keep the label unchanged', 'make it a couch warmer and add a plant']) {
      expect(askOnDeviceServesV1(words, photo), words).toBe(true);
    }
  });

  it('leaves exceptions, second parts, spelling and the ordinary readers as they were for every name', () => {
    const read = (template: string, noun: string) => {
      const words = template.replace('X', noun);
      return plain({ steps: readCreativeAssignmentCompoundStepsV1(words, size), subject: readSubjectBackgroundRequest(words, 'local', size),
        graph: askOnDeviceGraphV1(words, photo)?.operations, region: canDraftCreativeAssignmentInRegionV1(words), spelling: repairAskSpellingV1(words) }, noun);
    };
    const controls = new Map(TEMPLATES.map(template => [template, read(template, UNLISTED)]));
    const changed = NOUNS.filter((_, index) => index % 5 === 0).flatMap(noun => TEMPLATES.filter(template => read(template, noun) !== controls.get(template)).map(template => template.replace('X', noun)));
    expect(changed).toEqual([]);
    expect(repairAskSpellingV1('make it a couch vintage').text).toContain('touch');
  }, 60_000);
});

describe('askNamesUnreadObjectV1', () => {
  it('knows a clear change to an object the device may not find', () => {
    for (const words of ['make the spatula blue', 'Make the wooden spatula brighter.', 'please darken the old garden gnome', 'make my sweater warmer', 'make the chair blue',
      'make the basket pop', 'make the basket pop more', 'make the basket stand out', 'make the trash can blue']) {
      expect(askNamesUnreadObjectV1(words), words).toBe(true);
    }
    expect(EVERYDAY_OBJECT_WORDS.filter(word => !askNamesUnreadObjectV1(`make the ${word} pop more`) || askClarificationOptions(`make the ${word} pop more`, null) !== null)).toEqual([]);
    expect(askClarificationOptions('make the basket pop more', null)).toBeNull();
  });

  it('is false for an unclear change, a served request, and words about the photo', () => {
    for (const words of ['make it amazing', 'make the spatula amazing', 'make the bottle blue', 'make the mug blue', 'make the mug pop more', 'warm the vase', 'make it blue', 'warmer', 'make the photo brighter',
      'make the colors warmer', 'make the lighting warmer', 'make the shadows blue', 'brighten the eyes', 'make the midtones brighter', 'make the darks brighter', '']) {
      expect(askNamesUnreadObjectV1(words), words).toBe(false);
    }
  });
});

describe('a request that is vague only in part, or not at all', () => {
  /** Where each of these went before Ask knew any vague words. With an engine set up, Send starts it at once for the second list. */
  const DEVICE = [
    'darken it, it looks off', 'the lighting is bad, darken it', 'it looks bad, make it darker', 'make it brighter, the lighting is bad', 'make it warmer, it looks cheap',
    'clean it up and make it warmer', 'fix this and make it warmer', 'clean up the background, replace it with marble', 'whiten it and make it warmer', 'whiten it and remove the label',
    'it looks bad, crop it to square', 'it looks off, straighten it', 'fix the lighting, it looks bad', 'fix the colors, it looks bad', 'the lighting is bad, add contrast',
    'clean it up, then crop to a square', 'clean it up for my shop', 'clean it up but keep the label', 'fix this but not the background', 'enhance it and remove the background',
    'make it better and add a shadow', 'tidy the background and make it brighter', 'whiten the background and fix this', 'remove the background, it looks bad', 'whiten it but not the product',
    'clean it up and remove the wires', 'something is off, make the label blue', 'the background looks bad, blur it', 'make it brighter and tidy the background', 'fix it with the pen',
    'something is off and add a vignette', 'darken it', 'make it brighter', 'make it warmer', 'crop to square', 'whiten the background', 'make the label blue', 'sharpen it', 'add contrast', 'black and white',
    'clean up the label', 'whiten the teeth', 'fix the color cast', 'white balance', 'blur the background', 'increase contrast and sharpen it', 'clean it up a bit', 'clean it up more', 'whiten it more',
    'make it pop', 'it looks flat', 'it looks dull', "it's too dark", "it's too bright",
  ];
  const ENGINE = [
    'something is off with the label', 'something is wrong with the logo', 'something is weird with the shadow', 'something is wrong with the handle', 'the background is messy, replace it with marble',
    'tidy the background and add a plant', 'it looks bad, remove the label', 'it looks cheap, make the background marble', 'it looks bad on the left', 'the lighting is bad on the left',
    'undo that, it looks bad', 'never mind, it looks bad', 'make it look expensive and warmer', 'it looks bad, try again', 'it looks weird, what happened?', 'it looks bad with the shadow',
    'the light looks off, make it a sunset', 'it looks cheap, put it on a beach', 'remove the label', 'remove the background', 'add a plant', 'replace the background with marble', 'put it on a beach', 'fix the label',
    'clean up the wires', 'make the background white', 'undo that', 'what is wrong with it?', 'does it look bad?', 'is the lighting bad?', "it doesn't look bad", 'not bad', "don't clean it up", "don't fix it",
    'it looks good', 'nothing is wrong', 'it looks amazing', 'make it amazing', 'make it look like a magazine', 'mejora la foto', 'more', 'a bit less', 'start over', 'make it less cheap', 'make it look like an ad',
  ];
  const VAGUE = [
    'fix this', 'enhance', 'make it better', 'make it nicer', 'fix the lighting', 'fix the exposure', 'clean it up', 'make it cleaner', 'it looks bad', 'something is off', 'it looks cheap and ugly', 'the lighting is bad', 'make it look expensive',
    'it looks bad, fix it', 'something is off, can you fix it?', 'clean it up and make it better', "it doesn't look right", 'whiten it',
  ];
  const measured = (backdrop: readonly number[], product: readonly number[]) => {
    const data = new Uint8Array(64 * 64 * 4), dimensions = { width: 64, height: 64 };
    for (let i = 0; i < 64 * 64; i++) data.set([...(Math.abs(i % 64 - 31.5) < 15 && Math.abs(Math.floor(i / 64) - 31.5) < 15 ? product : backdrop), 255], i * 4);
    const plain = analysePhotoStatistics(data, undefined, dimensions);
    return { open: withExposureEvidence(plain, data, undefined, dimensions), plain };
  };
  it.each([
    ['dim', measured([165, 165, 165], [70, 30, 20])], ['very dark', measured([80, 80, 80], [70, 48, 38])],
    ['well exposed', measured([234, 234, 234], [120, 80, 60])], ['blown-out', measured([255, 241, 201], [255, 69, 69])],
  ])('goes where it went, and drafts what it drafted, on a %s photo', (_name, { open, plain }) => {
    const stays = (words: string) => autoCorrectionKind(words) !== null || askOnDeviceServesV1(words, photo, open);
    const draft = (words: string, statistics: typeof open) => JSON.stringify(askOnDeviceGraphV1(words, photo, statistics)?.operations);
    expect(DEVICE.filter(words => !stays(words))).toEqual([]);
    expect(ENGINE.filter(stays)).toEqual([]);
    // A project set's numbers carry no evidence, so they read every request as Ask did before.
    expect([...DEVICE, ...ENGINE].filter(words => draft(words, open) !== draft(words, plain))).toEqual([]);
    // Vague all through, a request is answered here.
    expect(VAGUE.filter(words => !stays(words))).toEqual([]);
  });
});

it('routes an express open to review when paid images are on', () => {
  expect(askEngineOpenTarget('express', () => false, false)).toBe('express');
  expect(askEngineOpenTarget('express', () => false, true)).toBe('review');
  expect(askEngineOpenLabel(askEngineOpenTarget('express', () => false, true))).toBe(askEngineOpenLabel('review'));
});
