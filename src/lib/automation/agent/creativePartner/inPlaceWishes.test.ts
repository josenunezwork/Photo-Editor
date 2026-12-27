import { describe, expect, it } from 'vitest';
import { dropsTheDraft, readInPlaceWish } from './inPlaceWishes';

describe('wishes Ask carries out as soon as they are said', () => {
  it.each(['make the page flat', 'make the poster flat', 'straighten the receipt', 'make the sign straight', 'show the document from the front', 'make the screen square'])(
    'opens Clean Up a Page for "%s"', said => expect(readInPlaceWish(said)).toEqual({ kind: 'page' }));
  it.each(['straighten it', 'make it flat', 'flatten the document', 'make the walls straight'])('leaves "%s" to the rest of Ask', said => expect(readInPlaceWish(said)).toBeNull());

  it.each([
    ['select the sky', 'sky', false], ['select everything but the sky', 'sky', true], ['select the background', 'subject', true],
    ['please select the product', 'subject', false], ['select everything but the dog', 'subject', true], ['select the mug', 'thing', false],
  ])('%s', (said, what, but) => expect(readInPlaceWish(said)).toMatchObject({ kind: 'select', what, but }));
  it('never takes a selection for a thing it does not know', () => expect(readInPlaceWish('select the third paragraph')).toBeNull());

  it('puts the draft away for "drop it", and never for a thing that is to go', () => {
    expect(['drop it', 'could you drop it please', 'discard this'].every(dropsTheDraft)).toBe(true);
    expect(['drop the background', 'drop a shadow', 'drop it by half a stop'].some(dropsTheDraft)).toBe(false);
  });
});
