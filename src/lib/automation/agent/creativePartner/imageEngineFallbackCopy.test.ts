import { expect, it } from 'vitest';
import { describeImageEngineFallback, describeImageEngineFallbackPlan, imageEngineFallbackKind, imageEngineQuickVersionWords, readImageEngineFallbackCanvas } from './imageEngineFallbackCopy';
import { describeCreativeAssignmentFallbackHintV1, describeCreativeAssignmentHintV1 } from './replyLine';

it.each([
  ['Replace the background with a sunlit kitchen counter', 'background'],
  ['Replace black background with a sunlit kitchen counter; preserve handbag and purse', 'background'],
  ['Extend to square and fill naturally', 'extension'],
  ['Extend canvas to square and fill naturally', 'extension'],
  ['Outpaint the edges', 'extension'],
  ['Add soft morning light from left and realistic cast shadow', 'lighting'],
] as const)('answers in its own words, never quoting the request: %s', (words, kind) => {
  expect(imageEngineFallbackKind(words)).toBe(kind);
  const expected = describeImageEngineFallbackPlan(words)!.sentence;
  expect(describeImageEngineFallback(words)).toBe(expected);
  expect(expected).not.toContain(words);
  expect(expected).not.toMatch(/[“”"]/u);
  expect(describeCreativeAssignmentHintV1({ unserved: [{ wording: words, support: 'unsupported' }], conversation: null })?.text).toBe(expected);
  expect(describeCreativeAssignmentFallbackHintV1([{ wording: words, support: 'unsupported' }]).text).toBe(expected);
});

it.each(['Make it warmer', 'More contrast', 'Crop to square', 'Blur the background', 'Extend the warmth into the shadows'])('leaves supported adjustments and ordinary cropping to their own replies: %s', words => {
  expect(imageEngineFallbackKind(words)).toBeNull();
  expect(describeImageEngineFallback(words)).toBeNull();
});

it('turns each engine-only request into an on-device version Ask can send', () => {
  expect(describeImageEngineFallbackPlan('Replace the background with a beach')).toMatchObject({ kind: 'background',
    alternatives: [{ label: 'White Background', words: 'Make the background white' }, { label: 'Blur Background', words: 'Blur the background' }] });
  expect(describeImageEngineFallbackPlan('Add soft morning light from left and realistic cast shadow')).toMatchObject({ kind: 'lighting',
    alternatives: [{ label: 'Light from the Left', words: 'Make it warmer and brighter', then: 'Only the left side' }] });
  expect(describeImageEngineFallbackPlan('Relight the portrait')?.alternatives[0]).toEqual({ label: 'Warmer, Brighter Light', words: 'Make it warmer and brighter' });
  const extension = describeImageEngineFallbackPlan('Extend to square and fill naturally');
  expect(extension).toMatchObject({ kind: 'extension', canvas: { aspect: [1, 1], side: 'auto' }, alternatives: [{ label: 'Extend to Square' }] });
  expect(extension?.sentence).toBe('New photo content needs the image engine. Here I can extend the canvas from the photo’s edges.');
});

it.each([
  ['Replace the background with a sunny beach', 'A new scene needs the image engine.', 'Here I can do a plain white or a blurred background.'],
  ['Add soft morning light from left and realistic cast shadow', 'New light and shadows need the image engine.', 'Here I can warm and brighten it from the left.'],
  ['Relight the portrait', 'New light and shadows need the image engine.', 'Here I can warm and brighten it.'],
] as const)('splits the answer into what needs the engine and what works here: %s', (words, need, offers) => {
  expect(describeImageEngineFallbackPlan(words)).toMatchObject({ need, offers, sentence: `${need} ${offers}` });
});

// The sentence answers the request before any draft exists (and stays on it if none comes), so it offers, never claims.
it.each(['Replace the background with a sunny beach', 'Add soft morning light from left and realistic cast shadow', 'Relight the portrait'])(
  'offers the on-device version without saying it is already on the photo: %s', words => {
    const sentence = describeImageEngineFallbackPlan(words)!.sentence;
    expect(sentence).not.toMatch(/\bhere is\b/iu);
    expect(sentence).toContain('Here I can');
  });

it.each([
  ['Extend the photo to 16:9', { aspect: [16, 9], side: 'auto' }],
  ['Extend the left side', { aspect: null, side: 'left' }],
  ['Extend the sky', { aspect: null, side: 'top' }],
  ['Widen the photo', { aspect: null, side: 'sides' }],
  ['Outpaint the edges', { aspect: null, side: 'auto' }],
] as const)('reads the canvas an extension asks for: %s', (words, canvas) => {
  expect(readImageEngineFallbackCanvas(words)).toEqual(canvas);
});

it('names the on-device stand-in a connected engine shows while it works, and none for an extension', () => {
  expect(imageEngineQuickVersionWords('Replace the background with a beach')).toBe('Make the background white');
  expect(imageEngineQuickVersionWords('Add soft morning light from left and realistic cast shadow')).toBe('Make it warmer and brighter');
  expect(imageEngineQuickVersionWords('Extend to square and fill naturally')).toBeNull();
  expect(imageEngineQuickVersionWords('Make it warmer')).toBeNull();
});
