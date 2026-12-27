import { describe, expect, it } from 'vitest';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { canDraftCreativeAssignmentInRegionV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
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

it('routes an express open to review when paid images are on', () => {
  expect(askEngineOpenTarget('express', () => false, false)).toBe('express');
  expect(askEngineOpenTarget('express', () => false, true)).toBe('review');
  expect(askEngineOpenLabel(askEngineOpenTarget('express', () => false, true))).toBe(askEngineOpenLabel('review'));
});
