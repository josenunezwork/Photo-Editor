import { describe, expect, it } from 'vitest';
import { readWorkQuestion, readWorkTakeBack } from './workWords';

describe('taking work back by words', () => {
  it('names exactly the photos that go back, or those that stay', () => {
    expect(readWorkTakeBack('undo that')).toMatchObject({ steps: 1, photos: 'all', except: null });
    expect(readWorkTakeBack('not that one, undo it for the third')).toMatchObject({ steps: 1, photos: [3], except: null });
    expect(readWorkTakeBack('undo that on photos 2 and 4')).toMatchObject({ photos: [2, 4], except: null });
    expect(readWorkTakeBack('undo it for all but these')).toMatchObject({ photos: 'all', except: 'selected' });
    expect(readWorkTakeBack('keep these, undo the others')).toMatchObject({ photos: 'all', except: 'selected' });
    expect(readWorkTakeBack('undo all except the second')).toMatchObject({ photos: 'all', except: [2] });
    expect(readWorkTakeBack('undo the last two')).toMatchObject({ steps: 2, photos: 'all' });
  });

  // Each of these would take back dozens of kept photos if it were read as "undo that".
  it.each(['undo that and make it warmer', 'there is lint on the tablecloth, take it off', 'the lamp is on the wrong side, reverse it', 'nope', 'not like that',
    'i hate this', 'fresh white file, start over', 'oops undid it by mistake, get it back', 'should i undo that?', 'make the third one brighter', 'put the logo on these',
    'bring the background back a little', 'take the sticker off'])('leaves "%s" to Ask\'s other readers', words => {
    expect(readWorkTakeBack(words)).toBeNull();
  });

  it('reads a question about the work as a question and a wish as none', () => {
    expect(readWorkQuestion('which ones are not exported yet')).toEqual({ about: 'unsent' });
    expect(readWorkQuestion('how many did you sharpen')).toMatchObject({ about: 'named', sent: false });
    for (const wish of ['export the photos', 'make the ones that are left brighter', 'show me a warmer version', 'which photos are too dark', 'what about a white background']) expect(readWorkQuestion(wish)).toBeNull();
  });

  it('hears the open photo however it is called', () => {
    for (const photo of ['this', 'this one', 'this photo', 'this picture']) expect(readWorkQuestion(`what did you do to ${photo}`)).toEqual({ about: 'one-photo', photo: 'selected', sent: false });
  });
});
