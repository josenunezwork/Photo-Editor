import { homedir } from 'node:os';
import { expect, it } from 'vitest';

import { brokenTool } from './brokenTool';
import { ToldFailure } from './deskToolsPort';

it('tells a cell what to do, keeps the cause for the record, and names no folder of the person in either', () => {
  const told = brokenTool(new ToldFailure('Nothing of that kind is there.')), known = brokenTool(new Error('This mask is empty, so there is nothing to cut out.'));
  expect(told.why).toBe('Nothing of that kind is there.');
  expect(known.why).toContain('Take a mask that lies on what is painted there');
  expect(known.cause).toBe('This mask is empty, so there is nothing to cut out.');
  for (const error of [new TypeError(`no ${homedir()}/Shop of Ann's/Übung 1/a b.png`), new Error("open '/private/var/folders/x1/Shop of Ann/a b.png'"), new Error('It stopped.', { cause: new Error('spawn /Volumes/Shop of Ann/a b.png') })]) {
    const { cause, why } = brokenTool(error);
    expect(cause).toContain('a b.png');
    expect(`${cause}${why}`).not.toMatch(/Ann|Übung|Users|Volumes|private/u);
    expect(why).toContain('numpy and cv2');
  }
  expect(brokenTool(new TypeError('x is undefined')).cause).toBe('TypeError: x is undefined');
  expect(brokenTool(new Error('See https://example.com/home/a and 3/4.')).cause).toBe('See https://example.com/home/a and 3/4.');
});
