import { expect, it } from 'vitest';

import { isAboutTheEditBefore, rememberKeptWish, wishKeptIn, withTheEditBefore } from './editBefore';

it('knows words that only measure the edit before', () => {
  for (const words of ['a bit less', 'A little less, please', 'stronger', 'much stronger', 'half of that', 'Half as strong', 'a little more', 'even more', 'too much', 'not so strong', 'Tone it down', 'make it softer', 'twice as much', 'not enough', "It's too strong", 'a touch weaker']) expect(isAboutTheEditBefore(words), words).toBe(true);
});

it('leaves words alone that name something', () => {
  for (const words of ['less warm', 'more contrast', 'a stronger shadow under the mug', 'half of the wall blue', 'more flowers', 'Make the text stronger', 'too much sky', 'less text', 'Make it blue', 'undo that', '']) expect(isAboutTheEditBefore(words), words).toBe(false);
});

it('gives the wish before along only while its step is the newest one, and only to such words', () => {
  const step = {}, other = {};
  rememberKeptWish(step, 'Give the mug a soft glow');
  rememberKeptWish(undefined, 'nothing');
  expect(withTheEditBefore('a bit less', step)).toContain('a bit less\n(They mean the edit made just before.');
  expect(withTheEditBefore('a bit less', step)).toContain('“Give the mug a soft glow”');
  expect([withTheEditBefore('a bit less', other), withTheEditBefore('a bit less', undefined), withTheEditBefore('Make it blue', step), wishKeptIn(other)]).toEqual(['a bit less', 'a bit less', 'Make it blue', null]);
});
