import { describe, expect, it } from 'vitest';
import { readSaidWords } from './spokenWords';

describe('the words to be written on the photo', () => {
  it.each([
    ['write hello on it in white', 'hello'],
    ['Write Hello on it.', 'Hello'],
    ['write "hello" on it in white', 'hello'],
    ['write hello on this in red', 'hello'],
    ['please write hello on it at the top', 'hello'],
    ['can you write hello on it in big white letters', 'hello'],
    ['write happy birthday Anna on it in gold', 'happy birthday Anna'],
    ['write hello in white on it', 'hello'],
    ['write hello on it, in white', 'hello'],
    ['write hello across it in white', 'hello'],
    ['write hello on it in dark blue', 'hello'],
    ['write on it hello in white', 'hello'],
    ['add the words summer sale on it at the bottom', 'summer sale'],
    ['put the title Our Garden on it in black', 'Our Garden'],
    ['add text that says hello on it in blue', 'hello'],
    ['put SALE on it in red', 'SALE'],
    ['write come on in on it in white', 'come on in'],
    ['write sale on this weekend at the top', 'sale on this weekend'],
    ['write "put it on it" in white', 'put it on it'],
    ['write SALE big at the top', 'SALE'],
    ['write Think big on it', 'Think big'],
    ['write Jenny in a curve at the bottom', 'Jenny'],
    ['write Ahead of the curve on it', 'Ahead of the curve'],
    ['write "hands on it" at the top', 'hands on it'],
    ["add the text 'bet on it' in white at the bottom", 'bet on it'],
  ])('reads %s', (sentence, words) => {
    expect(readSaidWords(sentence, 'Text').text).toBe(words);
  });
});
