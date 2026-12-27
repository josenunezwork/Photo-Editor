import { expect, it } from 'vitest';
import { readWanted, webNames } from './webPhotos';

it('gives names that work in a web address, and never one twice', () => {
  expect([...webNames(['Becher Größe 1.jpg', 'becher-grosse_1.png', 'IMG_2041.JPG', '猫.png'], 'web').values()]).toEqual(['becher-grosse-1.jpg', 'becher-grosse-1-2.jpg', 'img-2041.jpg', 'photo.jpg']);
  expect([...webNames(['0004-Mug a.jpg-result.png', 'Bag.PNG', 'bag.jpg'], 'keep').values()]).toEqual(['Mug a.jpg', 'Bag.jpg', 'bag-2.jpg']);
});

it('says what is wrong with the options', () => {
  expect(() => readWanted(['--in', 'a', '--out', 'b', '--max-kb', '0'])).toThrow('--max-kb needs a whole number');
  expect(() => readWanted(['--in', 'a', '--quality', '3'])).toThrow('--quality is no option');
  expect(() => readWanted(['--in', 'a'])).toThrow('Give --in and --out');
  expect(readWanted(['--in', 'a', '--out', 'b', '--max-kb', '150'])).toMatchObject({ maxBytes: 150_000, names: 'keep' });
});
