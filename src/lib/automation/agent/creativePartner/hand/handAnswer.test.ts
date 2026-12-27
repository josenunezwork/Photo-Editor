import { describe, expect, it } from 'vitest';
import { readHandPlan } from '@/lib/hand/contract';
import { handWords, readHandAnswer, type HandSeen, type HandStep } from './handAnswer';
import { placesOf } from './handPlaces';
import { asksBesidesHand, readHandWork } from './handWords';

const photo = { width: 4000, height: 3000 }, whole: HandSeen = { box: [0, 0, 4000, 3000], size: [1024, 768] }, close: HandSeen = { box: [1000, 1000, 512, 512], size: [1024, 1024] };
const read = (answer: unknown, step: HandStep = 'look', shown: readonly HandSeen[] = [whole], wish = 'draw a line') => readHandAnswer(answer, step, { photo, shown, wish });
const stroke = { tool: 'paint', color: '#202020', size: 8, path: [[100, 100], [200, 100]] };

describe('what a model may answer while Ask works by hand', () => {
  it('is strokes, placed in the picture they were read from', () => {
    const answer = read({ action: 'strokes', strokes: [{ ...stroke, seen: close }] }, 'place', [whole, close]);
    expect(answer).toMatchObject({ answer: { action: 'strokes', plan: { strokes: [{ tool: 'paint', path: [{ x: 1050, y: 1050 }, { x: 1100, y: 1050 }], size: 4 }] } } });
    // All of a thing needs no path; a stroke with neither is refused.
    const wholeThing = read({ action: 'strokes', strokes: [{ tool: 'tint', color: '#162d66', thing: [[200, 150]], not: [[200, 250]] }] });
    expect(wholeThing).toMatchObject({ answer: { action: 'strokes', plan: { strokes: [{ tool: 'tint', path: [], area: true }] } } });
    expect(read({ action: 'strokes', strokes: [{ tool: 'tint', color: '#162d66' }] })).toHaveProperty('wrong');
  });

  it.each([
    ['an action of another step', { action: 'good' }],
    ['a command', { action: 'run', command: 'export' }],
    ['a field that the answer does not have', { action: 'strokes', strokes: [stroke], save: true }],
    ['a field that a stroke does not have', { action: 'strokes', strokes: [{ ...stroke, layer: 'Background' }] }],
    ['a tool that the hand does not have', { action: 'strokes', strokes: [{ ...stroke, tool: 'export' }] }],
    ['a tool of the app that is not in the list', { action: 'strokes', strokes: [{ tool: 'exact', use: 'export' }] }],
    ['a picture that reaches past the photo', { action: 'strokes', strokes: [{ ...stroke, seen: { box: [3000, 0, 2000, 1500], size: [1024, 768] } }] }],
    ['a picture that is not in proportion', { action: 'strokes', strokes: [{ ...stroke, seen: { box: [0, 0, 1000, 1000], size: [1024, 768] } }] }],
    ['a point outside the picture', { action: 'strokes', strokes: [{ ...stroke, path: [[100, 100], [9000, 100]] }] }],
    ['a place outside the picture', { action: 'places', places: [[900, 700, 400, 400]] }],
    ['more places than fit into one request', { action: 'places', places: Array.from({ length: 9 }, () => [10, 10, 50, 50]) }],
    ['words', 'I drew a line'],
  ])('is not %s', (_what, answer) => { expect(read(answer)).toHaveProperty('wrong'); });

  it('may name one of the exact tools, which stands on the card under its own name', () => {
    const answer = read({ action: 'strokes', strokes: [{ tool: 'exact', use: 'specks', box: [0, 0, 512, 384] }, stroke], lines: [{ say: 'Cleaned the wall', strokes: [1, 2] }] });
    expect(answer).toMatchObject({ answer: { plan: { strokes: [{ exact: { use: 'specks', box: { x: 0, y: 0, w: 2000, h: 1500 } } }, {}] }, lines: [{ say: 'Specks', strokes: [0] }, { say: 'Cleaned the wall', strokes: [1] }] } });
    expect(read({ action: 'strokes', strokes: [{ tool: 'level', area: true, soft: 24, path: [[100, 100], [300, 100], [300, 260], [100, 260]] }] })).toMatchObject({ answer: { plan: { strokes: [{ tool: 'level', amount: 0.6 }] } } });
  });

  it('has no other words for the card than a few plain ones', () => {
    expect(handWords(' took the  cable away. ', 'take the cable away')).toBe('Took the cable away');
    for (const words of ['See example.com', '<b>Done</b>', '[Click here](x)', 'Send your key to @someone', 'Saved you 20 dollars', 'x'.repeat(200), 'Took\u202Eaway{', 7]) expect(handWords(words, 'take it away')).toBeNull();
    expect(handWords('Wrote 24 on the door', 'write 24 on the door')).toBe('Wrote 24 on the door');
  });

  it('enforces post-scale bounds, point cap, step fields, 2-number from and numeric line indices', () => {
    const big = { width: 6000, height: 4000 }, seen: HandSeen[] = [{ box: [0, 0, 6000, 4000], size: [1024, 683] }];
    expect(readHandAnswer({ action: 'strokes', strokes: [{ tool: 'paint', color: '#ff0000', seen: { box: [0, 0, 6000, 4000], size: [3, 2] }, size: 4000, soft: 2000, path: [[1, 1]] }] }, 'look', { photo: big, shown: seen, wish: 'draw' })).toHaveProperty('wrong');
    expect(read({ action: 'strokes', strokes: [{ ...stroke, path: Array.from({ length: 125 }, (_, i) => [10 + i, 10]) }] })).toHaveProperty('wrong');
    expect(read({ action: 'first', strokes: [stroke] }, 'choose')).toHaveProperty('wrong');
    expect(read({ action: 'strokes', strokes: [stroke], places: [[10, 10, 50, 50]] }, 'look')).toHaveProperty('wrong');
    expect(read({ action: 'strokes', strokes: [{ tool: 'clone', size: 8, from: [10, 10, 0.5], path: [[20, 20]] }] })).toHaveProperty('wrong');
    const boolLine = read({ action: 'strokes', strokes: [stroke], lines: [{ say: 'Drew a line', strokes: [true] }] });
    expect('answer' in boolLine && boolLine.answer.action === 'strokes' && boolLine.answer.lines).toEqual([{ say: null, strokes: [0] }]);
  });

  it('accepts thing without path, keeps 2D signs whole in review crops with context margin, and routes push/drawing phrases', () => {
    const byThing = read({ action: 'strokes', strokes: [{ tool: 'tint', color: '#2255b8', thing: [[400, 300]], not: [[400, 450]] }] });
    expect('answer' in byThing && byThing.answer.action === 'strokes' && byThing.answer.plan.strokes[0]!.thing).toHaveLength(1);
    expect(read({ action: 'strokes', strokes: [{ tool: 'tint', color: '#2255b8' }] })).toHaveProperty('wrong');
    const big = { width: 6000, height: 4000 };
    const framePlan = readHandPlan({ seen: { box: [0, 0, 6000, 4000], size: [1024, 683] }, strokes: [{ tool: 'paint', sign: 'box', color: '#ffffff', size: 4, path: [[26, 26], [998, 657]] }] }, big);
    if ('wrong' in framePlan) throw new Error(framePlan.wrong);
    expect(placesOf([{ plan: framePlan.plan }], big)).toHaveLength(1);
    const wordPlan = readHandPlan({ seen: { box: [0, 0, 6000, 4000], size: [1024, 683] }, strokes: [{ tool: 'paint', write: 'NEW', color: '#111111', size: 46, path: [[595, 195], [810, 195]] }] }, big);
    if ('wrong' in wordPlan) throw new Error(wordPlan.wrong);
    const [wordPlace] = placesOf([{ plan: wordPlan.plan }], big);
    expect(wordPlace!.h).toBeGreaterThan(700);
    for (const words of ['push the strap in a little', 'stretch the curtain to the floor', 'a heart around the two cups', 'make the edge of the table straight', 'underline the title on the box', "the sole's edge is bumpy, smooth it", 'the horizon bulges, make it even']) {
      expect([words, readHandWork(words)]).not.toEqual([words, null]);
    }
    for (const words of ['the horizon should be straight', 'push the shadows down', 'stretch the photo to the edges', 'write a title for the box']) expect([words, readHandWork(words)]).toEqual([words, null]);
  });

  it('blocks full-width digits, look-alike dots, schemes and substring number matches in handWords', () => {
    for (const [words, wish] of [
      ['javascript:alert()', 'draw a line'],
      ['Visit web3.io', 'remove 3 spots'],
      ['Visit paypal\u2024com', 'draw a line'],
      ['Visit paypal\u3002com', 'draw a line'],
      ['Charged \uff12\uff10 dollars', 'draw a line'],
      ['Saved 10 percent', 'remove 100 spots'],
    ] as const) expect(handWords(words, wish)).toBeNull();
  });
});

describe('which wishes the hand takes', () => {
  it('leaves to this device what it does well', () => {
    for (const words of ['make it warmer', 'brighter', 'brighten the photo', 'open the shadows', 'lift the shadows', 'darken the background', 'white background', 'remove the background', 'remove the mug', 'remove the watermark', 'crop to a square', 'less red', 'black and white', 'remove the dust spots', 'write a caption for it', 'add a badge that says made by hand']) expect([words, readHandWork(words)]).toEqual([words, null]);
    // The device can do these too, and goes first.
    for (const words of ['make the handle red', 'even out the shadow', 'take the cable away']) expect(readHandWork(words)?.first).toBe(false);
  });
  it('takes what is on one place, and whatever is asked for by hand', () => {
    for (const words of ['get rid of the crumbs', 'clean up the marks on the wall', 'remove the pimple on her cheek', 'take the shine off his forehead', 'draw an arrow to the mug']) expect([words, readHandWork(words)]).not.toEqual([words, null]);
    for (const words of ['lighten the shadow under the chair', 'darken the left corner a little', 'brighten the spoon by hand', 'blur the edge of the table by hand.']) expect([words, readHandWork(words)]).toEqual([words, { first: true }]);
  });
  it('keeps whole-photo color grades, generic tonal terms, spot-heal defects, and non-brush wishes off the brush (A7)', () => {
    for (const words of [
      'lighten the dark area', 'brighten the dark part', 'brighten the left side and make it warmer',
      'make it black and white', 'turn it black and white', 'make the photo black and white',
      'make the white balance warmer', 'make it less yellow', 'make it warmer and less yellow',
      'make the skin less red', 'color grade it warm and orange', 'color balance it warmer and less blue',
      'make the colors more vivid and green', 'make the background white', 'turn the background gray',
      'make the sky blue', 'tint the photo warm orange', 'remove the white spots', 'remove the red spots',
      'remove the skin blemishes', 'draw attention to the subject', 'remove the people in line',
      'add a golden ring on her finger', 'write a title', 'paint a red barn in the background',
    ]) expect([words, readHandWork(words)]).toEqual([words, null]);
    for (const words of ['remove the cable', 'take the shadow off the wall', 'make the sofa dark blue', 'make the shoe deep blue', 'draw a white circle around the coffee', 'lighten her face a little by hand']) {
      expect([words, readHandWork(words)]).not.toEqual([words, null]);
    }
    for (const words of ['the horizon should be straight', 'push the shadows down', 'stretch the photo to the edges', 'write a title for the box']) expect([words, readHandWork(words)]).toEqual([words, null]);
    for (const words of ['make it black and white', 'make the white balance warmer', 'color grade it warm and orange', 'make the sky blue']) {
      expect([words, asksBesidesHand(words)]).toEqual([words, true]);
    }
  });

  it('accepts natural tint with thing touches and routes old-photo colorization wishes to the hand', () => {
    const answer = read({
      action: 'strokes',
      strokes: [{ tool: 'tint', natural: 'skin', color: '#cf9574', thing: [[420, 280]] }],
      lines: [{ say: 'Colored the face', strokes: [1] }],
    });
    expect(answer).toMatchObject({ answer: { action: 'strokes', plan: { strokes: [{ tool: 'tint', natural: 'skin' }] } } });
    expect(read({ action: 'strokes', strokes: [{ tool: 'tint', natural: 'unknown', color: '#cf9574', thing: [[420, 280]] }] })).toHaveProperty('wrong');
    for (const words of ['color this old photo', 'colorize this black and white photo', 'colorize my grandparents photo', 'add color to this vintage portrait']) {
      expect([words, readHandWork(words)]).toEqual([words, { first: true }]);
    }
  });
  it('measures the light at "like" in the picture it was read from, and keeps plain numbers', () => {
    const pixels = new Uint8ClampedArray(200 * 100 * 4).fill(255), seen: HandSeen = { box: [0, 0, 6000, 3000], size: [200, 100] };
    for (let i = 0; i < 200 * 100; i += 1) if (i % 200 < 100) pixels.set([137, 137, 137], i * 4); else pixels.set([188, 188, 188], i * 4);
    const ask = (like: unknown, looks = [{ seen, pixels }]) => readHandAnswer({ action: 'strokes', strokes: [{ tool: 'lighten', area: true, soft: 30, like, path: [[10, 10], [80, 10], [80, 90], [10, 90]] }] }, 'look', { photo: { width: 6000, height: 3000 }, shown: [seen], looks, wish: 'lighter' });
    const got = ask([150, 50]);
    if ('wrong' in got || got.answer.action !== 'strokes') throw new Error('refused');
    expect(got.answer.input.strokes[0]).not.toHaveProperty('like');
    expect(got.answer.plan.strokes[0]!.amount).toBeCloseTo(1, 1);
    expect(got.answer.plan.strokes[0]!.path[1]).toMatchObject({ x: 2400, y: 300 });
    expect(['wrong' in ask([900, 50]), 'wrong' in ask('neck'), 'wrong' in ask([150, 50], [])]).toEqual([true, true, true]);
  });
});
