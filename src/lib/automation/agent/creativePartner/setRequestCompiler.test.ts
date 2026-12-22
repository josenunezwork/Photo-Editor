import { describe, expect, it } from 'vitest';
import { analysePhotoStatistics } from './photoStatistics';
import {
  appendSetPhotoFollowUpWords,
  compileSetPhotoOperations,
} from './setPhotoOperations';
import { isMatchPhotoToOthersRequest, readAskSetRequest } from './setRequestCompiler';

function uniformStats(rgb: readonly [number, number, number], highlightRgb?: readonly [number, number, number]) {
  const width = 64, height = 64;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const p = i * 4;
    const isHi = highlightRgb !== undefined && i < 64;
    const c = isHi ? highlightRgb! : rgb;
    rgba[p] = c[0]; rgba[p + 1] = c[1]; rgba[p + 2] = c[2]; rgba[p + 3] = 255;
  }
  return analysePhotoStatistics(rgba, undefined, { width, height })!;
}

describe('setRequestCompiler', () => {
  it('routes an explicit open-tab header, white background, and exact dimensions as one local set', () => {
    expect(readAskSetRequest('Do this to all open photos: white background, 1000×1000', {
      hasOpenDocument: true, availableSetCount: 2,
    })).toMatchObject({
      scope: 'tabs', backgroundFill: { rgb: [255, 255, 255], frameSubject: true, frameSize: { width: 1000, height: 1000 } },
      engineStepWords: null,
    });
  });
  it('preserves the requested order when a compound is applied to each tab', () => {
    const intent = readAskSetRequest('Do this to all open photos: cool it, then brighten it', {
      hasOpenDocument: true, availableSetCount: 2,
    })!;
    const operations = compileSetPhotoOperations({ intent, statistics: uniformStats([130, 130, 130]), size: { width: 320, height: 320 } });
    expect(operations.map(operation => operation.kind)).toEqual(['temperature', 'exposure']);
  });

  it.each([
    ['Make all the open photos a little brighter and warmer', 160],
    ['Make all the open photos slightly lighter and cooler', -160],
    ['Make all the open photos a little brighter, then warmer', 480],
    ['Make all the open photos a little brighter and warmer by 30%', 300],
  ])('honours the amount and scope of a compound adjustment in “%s”', (text, temperaturePermille) => {
    const intent = readAskSetRequest(text, { hasOpenDocument: true, availableSetCount: 3 })!;
    expect(intent).toMatchObject({ originalText: text, scope: 'tabs', engineStepWords: null });
    const operations = compileSetPhotoOperations({ intent, statistics: null, size: { width: 1000, height: 1000 } });
    expect(operations).toEqual([
      { kind: 'exposure', exposureMilliEv: 120 },
      { kind: 'temperature', temperaturePermille, tintPermille: 0 },
    ]);
  });

  it('compiles all canonical whole-set prompts and leaves single-photo requests to the single-photo compiler', () => {
    const consistent = readAskSetRequest('make all of these consistent: white background, same brightness', {
      hasOpenDocument: true,
      availableSetCount: 15,
    });
    expect(consistent).toMatchObject({
      scope: 'auto',
      subjectFilter: 'all',
      toneMatch: 'full',
      backgroundFill: {
        rgb: [255, 255, 255],
        hex: '#ffffff',
        frameSubject: true,
        shadow: 'keep',
      },
    });

    const products = readAskSetRequest('put every product on white', {
      hasOpenDocument: true,
      availableSetCount: 15,
    });
    expect(products).toMatchObject({
      subjectFilter: 'product',
      toneMatch: 'none',
      backgroundFill: {
        rgb: [255, 255, 255],
        frameSubject: true,
      },
    });

    const portraits = readAskSetRequest('give every portrait the same warm look as this one', {
      hasOpenDocument: true,
      availableSetCount: 15,
    });
    expect(portraits).toMatchObject({
      subjectFilter: 'portrait',
      referenceLook: {
        target: 'current',
        extraWords: 'warm look',
      },
    });

    const matchFirst = readAskSetRequest('match these to the first photo', {
      hasOpenDocument: false,
      availableSetCount: 15,
    });
    expect(matchFirst).toMatchObject({
      subjectFilter: 'all',
      referenceLook: {
        target: 'first',
        extraWords: null,
      },
    });

    const brighter = readAskSetRequest('make them all a bit brighter', {
      hasOpenDocument: true,
      availableSetCount: 6,
    });
    expect(brighter).toMatchObject({
      subjectFilter: 'all',
      directAdjustmentWords: 'make it a bit brighter',
      engineStepWords: null,
    });

    // Single-photo requests with an open document return null so single-photo Ask runs untouched.
    expect(readAskSetRequest('make it warmer', { hasOpenDocument: true, availableSetCount: 15 })).toBeNull();
    expect(readAskSetRequest('put this on white', { hasOpenDocument: true, availableSetCount: 15 })).toBeNull();
  });

  it('uses a batch for explicit photo targets and leaves anaphoric objects on the open photo', () => {
    const options = { hasOpenDocument: true, availableSetCount: 10 };
    expect(readAskSetRequest(
      'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor, light that matches the warehouse.',
      options,
    )).toBeNull();
    expect(readAskSetRequest('Select the two jackets and make them cooler', options)).toBeNull();
    expect(readAskSetRequest('Make them sharper', options)?.directAdjustmentWords).toBe('make it sharper');
    expect(readAskSetRequest('The shadows look harsh. Make all the photos softer', options)?.scope).toBe('project');
  });

  it('flags engine-only steps cleanly so cost can be shown before sending', () => {
    const engineSet = readAskSetRequest('put every product on a marble cafe table', {
      hasOpenDocument: true,
      availableSetCount: 8,
    });
    expect(engineSet).not.toBeNull();
    expect(engineSet!.engineStepWords).toContain('marble cafe table');
  });

  it('adapts per-photo brightness ceilings by measurement rather than applying one fixed scalar', () => {
    const intent = readAskSetRequest('make them all brighter', {
      hasOpenDocument: false,
      availableSetCount: 4,
    })!;
    const headroomStats = uniformStats([90, 90, 90], [160, 160, 160]);
    const nearClippedStats = uniformStats([150, 150, 150], [251, 251, 251]);

    const headroomOps = compileSetPhotoOperations({
      intent,
      size: { width: 2000, height: 1500 },
      statistics: headroomStats,
    });
    const nearClippedOps = compileSetPhotoOperations({
      intent,
      size: { width: 2000, height: 1500 },
      statistics: nearClippedStats,
    });

    const expA = headroomOps.find(op => op.kind === 'exposure');
    const expB = nearClippedOps.find(op => op.kind === 'exposure');
    expect(expA?.kind === 'exposure' && expA.exposureMilliEv).toBeGreaterThan(
      expB?.kind === 'exposure' ? expB.exposureMilliEv : 0,
    );

    // Follow-up complaint "too warm" cools only that photo's operation list.
    const cooled = appendSetPhotoFollowUpWords(
      headroomOps,
      'too warm',
      { width: 2000, height: 1500 },
      headroomStats,
    );
    const temp = cooled.find(op => op.kind === 'temperature');
    expect(temp?.kind === 'temperature' && temp.temperaturePermille).toBeLessThan(0);
  });
});

const cataloguePhrases: ReadonlyArray<readonly [string, boolean, 'none' | 'brightness' | 'full']> = [
  ['Make the products consistent on white', true, 'full'],
  ['Make the products uniform on white', true, 'full'],
  ['Make these consistent on a white background', true, 'full'],
  ['Keep the products consistent on white', true, 'full'],
  ['Make them all uniform on a white backdrop', true, 'full'],
  ['Put the products on a white background and match brightness', true, 'brightness'],
  ['Put all products on white and match exposure', true, 'brightness'],
  ['Place every product on white and even out brightness', true, 'brightness'],
  ['Put these on white and balance exposure', true, 'brightness'],
  ['White background and same brightness', true, 'brightness'],
  ['Clean background and uniform exposure', true, 'full'],
  ['Clean white background and even brightness', true, 'brightness'],
  ['Uniform white backgrounds and matching brightness', true, 'full'],
  ['Make these consistent: white background, same brightness', true, 'full'],
  ['Make them uniform: clean background, same exposure', true, 'full'],
  ['Make the products consistent', false, 'full'],
  ['Make the products uniform', false, 'full'],
  ['Make these photos look consistent', false, 'full'],
  ['Make them all the same brightness', false, 'brightness'],
  ['Make the products the same exposure', false, 'brightness'],
  ['Make all photos uniform brightness', false, 'brightness'],
  ['Make every product consistent exposure', false, 'brightness'],
  ['Match brightness', false, 'brightness'],
  ['Match the exposure', false, 'brightness'],
  ['Match exposures across the photos', false, 'brightness'],
  ['Even out brightness', false, 'brightness'],
  ['Even out the exposure', false, 'brightness'],
  ['Balance the brightness', false, 'brightness'],
  ['Equalize exposure', false, 'brightness'],
  ['Equalise the brightness', false, 'brightness'],
  ['Normalize exposure', false, 'brightness'],
  ['Normalise the brightness', false, 'brightness'],
  ['Same lighting', false, 'full'],
  ['Match white balance', false, 'full'],
  ['Make the products the same tone', false, 'full'],
  ['Put the products on white', true, 'none'],
  ['Put all products on a clean white background', true, 'none'],
  ['Clean background', true, 'none'],
];
it.each(cataloguePhrases)('compiles catalogue wording locally: %s', (text, background, toneMatch) => {
  const intent = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 10 });
  expect(intent).not.toBeNull();
  expect(intent?.engineStepWords).toBeNull();
  expect(intent?.toneMatch).toBe(toneMatch);
  expect(intent?.backgroundFill?.hex ?? null).toBe(background ? '#ffffff' : null);
});

it.each([
  'Make the products consistent on white and add a butterfly',
  'Put the products on a white background and invent a new logo',
  'Match brightness and put the products on a marble cafe table',
  'Make the products consistent with a forest behind them',
  'Put every product on white with flowers behind it',
])('keeps generative clauses visible alongside local work: %s', text => {
  const intent = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 10 });
  expect(intent?.engineStepWords).toBeTruthy();
  expect(Boolean(intent?.backgroundFill) || intent?.toneMatch !== 'none').toBe(true);
});

it.each([
  'consistent white backgrounds, centered products, matching brightness',
  'center all products', 'centre every product', 'centered', 'centred products', 'same size', 'same margins', 'square',
  'make them all centered and square',
  'put every product centered on blue',
])('uses local subject framing for catalogue requests: %s', text => {
  const intent = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 10 });
  expect(intent?.engineStepWords).toBeNull();
  expect(intent?.backgroundFill).toMatchObject({ frameSubject: true, margin: 0.1, frameToShorterSide: true });
  if (/square|same size/u.test(text)) expect(intent?.backgroundFill?.frameShape).toBe('square');
});

it('keeps framing settings and generative remainder independent of clause order', () => {
  const intent = readAskSetRequest('square, centered products, consistent white backgrounds, products fill 70% of the frame, add a butterfly', {
    hasOpenDocument: false, availableSetCount: 10,
  });
  expect(intent?.backgroundFill).toMatchObject({ frameSubject: true, frameShape: 'square', hex: '#ffffff' });
  expect(intent?.backgroundFill?.margin).toBeCloseTo(0.15);
  expect(intent?.backgroundFill?.preserveBackground).toBeUndefined();
  expect(intent?.engineStepWords).toBe('add a butterfly');
});

it('preserves a plain background when only framing is requested and never consumes scene-centering instructions', () => {
  const options = { hasOpenDocument: false, availableSetCount: 10 };
  expect(readAskSetRequest('same margins', options)?.backgroundFill?.preserveBackground).toBe(true);
  expect(readAskSetRequest('centered in a forest', options)?.engineStepWords).toBeTruthy();
  expect(readAskSetRequest('make it centered', { hasOpenDocument: true, availableSetCount: 10 })).toBeNull();
});

it('serves shop set starters on-device, straighten among them', () => {
  const options = { hasOpenDocument: false, availableSetCount: 6 };
  expect(readAskSetRequest('Put them on a white background', options)).toMatchObject({
    backgroundFill: { hex: '#ffffff', transparent: false },
    engineStepWords: null,
  });
  expect(readAskSetRequest('Even out the lighting', options)).toMatchObject({
    toneMatch: 'full',
    engineStepWords: null,
  });
  expect(readAskSetRequest('Make them sharper', options)).toMatchObject({
    directAdjustmentWords: 'make it sharper',
    engineStepWords: null,
  });
  expect(readAskSetRequest('Straighten', options)).toMatchObject({ directAdjustmentWords: 'straighten', engineStepWords: null });
});

it('classifies universal all/every/each targets as project scope while keeping open, selected and demonstrative scopes distinct', () => {
  const editorOpts = { hasOpenDocument: true, availableSetCount: 12 };
  expect(readAskSetRequest('make all the photos consistent on a pure white background', editorOpts)).toMatchObject({
    scope: 'project',
    toneMatch: 'full',
    backgroundFill: { hex: '#ffffff', frameSubject: true },
    engineStepWords: null,
  });
  expect(readAskSetRequest('put every product on white', editorOpts)?.scope).toBe('project');
  expect(readAskSetRequest('make each photo warmer', editorOpts)?.scope).toBe('project');
  expect(readAskSetRequest('make all open photos warmer', editorOpts)?.scope).toBe('tabs');
  expect(readAskSetRequest('make all selected photos warmer', editorOpts)?.scope).toBe('selection');
  expect(readAskSetRequest('make these consistent', editorOpts)?.scope).toBe('auto');
  expect(readAskSetRequest('make them all brighter', editorOpts)?.scope).toBe('auto');
});

it.each(['three', '3'])('keeps “all %s open photos” on the local open-tab adjustment path', count => {
  const text = `Make all ${count} open photos a little warmer`;
  expect(readAskSetRequest(text, { hasOpenDocument: true, availableSetCount: 3 })).toMatchObject({
    originalText: text,
    scope: 'tabs',
    directAdjustmentWords: 'make it a little warmer',
    engineStepWords: null,
  });
});

it.each([
  ['Brighten all open photos', 'tabs', 'brighten it'],
  ['Darken all three open photos a little', 'tabs', 'darken it a little'],
  ['Lighten each photo slightly', 'project', 'lighten it slightly'],
  ['Dim all selected photos', 'selection', 'dim it'],
])('compiles the whole-photo exposure request “%s” locally for %s', (text, scope, words) => {
  expect(readAskSetRequest(text, { hasOpenDocument: true, availableSetCount: 3 })).toMatchObject({
    originalText: text,
    scope,
    directAdjustmentWords: words,
    engineStepWords: null,
  });
});

it('compiles deictic whole-set reuse phrases locally instead of sending "do this to it" to the engine', () => {
  const editorOpts = { hasOpenDocument: true, availableSetCount: 12 };
  for (const phrase of [
    'do this to all of them',
    'apply this to all of them',
    'same edit on all of them',
    'do the same to all the photos',
  ]) {
    const deferred = readAskSetRequest(phrase, editorOpts);
    expect(deferred).toMatchObject({
      scope: 'project',
      reuseCurrentLook: true,
      engineStepWords: null,
    });
  }

  const withLook = readAskSetRequest('do this to all of them', {
    ...editorOpts,
    reusableAdjustmentWords: 'brighten it',
  });
  expect(withLook).toMatchObject({
    scope: 'project',
    directAdjustmentWords: 'brighten it',
    engineStepWords: null,
  });

  expect(readAskSetRequest('apply this to selected photos', editorOpts)).toMatchObject({
    scope: 'selection',
    reuseCurrentLook: true,
    engineStepWords: null,
  });
});

it('recognizes single-photo match-to-others requests and keeps them off the engine-only set path', () => {
  for (const phrase of [
    'match this photo to the others',
    'match it to the others',
    'match this to the rest of the project',
    'match this one to other photos',
  ]) {
    expect(isMatchPhotoToOthersRequest(phrase)).toBe(true);
    expect(readAskSetRequest(phrase, { hasOpenDocument: true, availableSetCount: 12 })).toBeNull();
    expect(readAskSetRequest(phrase, { hasOpenDocument: false, availableSetCount: 12 })).toBeNull();
  }
  expect(isMatchPhotoToOthersRequest('match these to the first photo')).toBe(false);
  expect(isMatchPhotoToOthersRequest('make them all match each other')).toBe(false);
});

it('falls back to reused concrete operations when relative adjustment words are already satisfied on a bright photo', () => {
  const brightStats = uniformStats([245, 245, 245]);
  const intent = readAskSetRequest('do this to all of them', {
    hasOpenDocument: true,
    availableSetCount: 12,
    reusableAdjustmentWords: 'brighten it',
  })!;
  const withoutFallback = compileSetPhotoOperations({
    intent,
    size: { width: 1000, height: 1000 },
    statistics: brightStats,
  });
  expect(withoutFallback).toEqual([]);

  const withFallback = compileSetPhotoOperations({
    intent: { ...intent, reusedOperations: [{ kind: 'exposure', exposureMilliEv: 350 }] },
    size: { width: 1000, height: 1000 },
    statistics: brightStats,
  });
  expect(withFallback).toEqual([{ kind: 'exposure', exposureMilliEv: 350 }]);
});
