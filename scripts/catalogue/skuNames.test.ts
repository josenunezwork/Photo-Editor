import { expect, it } from 'vitest';

import { readSkuNames } from './skuNames';

it('says everything that is wrong with a list of names at once', () => {
  const read = (names: object) => readSkuNames(new TextEncoder().encode(JSON.stringify(names)), new Set(['a.jpg', 'b.jpg', 'c.jpg']), ['a.jpg', 'b.jpg', 'c.jpg']);
  expect([...read({ 'a.jpg': 'one', 'b.jpg': 'two', 'c.jpg': 'three' }).values()]).toEqual(['one', 'two', 'three']);
  expect(() => read({ 'a.jpg': 'mug', 'b.jpg': 'Mug', 'x.jpg': 'no good' })).toThrow(new RegExp(['Unknown .*"x.jpg"', 'Invalid .*"x.jpg"', 'Duplicate .*"a.jpg", "b.jpg"', 'Missing .*"c.jpg"'].join('[^]*'), 'u'));
});
