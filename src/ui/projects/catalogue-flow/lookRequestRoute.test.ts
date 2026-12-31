import { describe, expect, it } from 'vitest';
import { lookRequestRoute } from './lookRequestRoute';

const settings = { name: '', request: '', margin: 0.29, background: '#d9d9d9', shadow: 'keep', size: { width: 1600, height: 1600 } } as const;
const route = (words: string) => lookRequestRoute({ words, look: { settings } });

// A suggested look has a setting for the background's colour and for no other: a colour of anything else is a wish for Ask.
describe('whose colour the words on the project page name', () => {
  it.each([
    'The rope handle in deep red on all the bags, everything else stays as it is',
    'Make the products red',
    'make the rope handle #aa3300',
    'make the handle colour darker',
    'red handle on the same background',
    'leave the background alone make the handle red',
    'remove the white sticker',
    'the sticker on the red ones',
    'put the bags on a white table',
    'make the photos black and white',
  ])('gives "%s" to Ask, word for word, and leaves the look alone', (words) => {
    expect(route(words)).toEqual({ kind: 'hand-to-ask', words });
  });

  it.each([
    ['light gray', '#f2f2f2'],
    ['make it light grey please', '#f2f2f2'],
    ['the background in white', '#ffffff'],
    ['background: #abc', '#aabbcc'],
    ['light grey background behind the product', '#f2f2f2'],
    ['put them on a white background', '#ffffff'],
    ['products on pure white', '#ffffff'],
    ['white for all product shots', '#ffffff'],
    ['change the white background to light grey', '#f2f2f2'],
    ['a bit darker background', '#bfbfbf'],
    ['a bit more room #222222', '#222222'],
  ])('takes "%s" as the background', (words, background) => {
    expect(route(words)).toMatchObject({ kind: 'revise', settings: { background } });
  });

  // Nothing is dropped without a word: what the look follows only in part is Ask's, all of it.
  it.each([
    ['the red handles on a white background', 'red handles', 'white background', { background: '#ffffff' }],
    ['light grey background behind the shiny product', 'shiny', 'light gray background', { background: '#f2f2f2' }],
    ['white background, remove the sticker', 'remove the sticker', 'white background', { background: '#ffffff' }],
    ['a bit more room and make it pop', 'make it pop', 'more room', { margin: 0.34 }],
  ])('gives "%s" to Ask whole, and says what it did not follow for where there is no Ask', (words, notFollowed, rest, settingsThen) => {
    const { half, ...given } = route(words) as Extract<ReturnType<typeof route>, { kind: 'hand-to-ask' }>;
    expect(given).toEqual({ kind: 'hand-to-ask', words });
    expect(half?.line).toBe(`Did not understand “${notFollowed}”, so nothing has changed. Press Send again for the rest: ${rest}.`);
    expect(half?.rest).toMatchObject({ kind: 'revise', settings: settingsThen });
    expect(half?.rest.line).toContain(`Skipped “${notFollowed}”.`);
  });

  it('says a limit it met, too', () => {
    expect(route('margin 60% and white background')).toMatchObject({ kind: 'revise', settings: { background: '#ffffff' }, line: expect.stringContaining('45%') as string });
  });

  it('takes "more white space" as room, and leaves the background', () => {
    expect(route('more white space')).toMatchObject({ kind: 'revise', changed: ['margin'], settings: { background: '#d9d9d9' } });
  });
});
