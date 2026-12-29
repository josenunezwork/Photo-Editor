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

  it('hears a question in other words, as long as every word is about the work', () => {
    for (const [text, about] of [['so what have you been up to', 'steps'], ['what still needs exporting', 'unsent'], ['did anything fail in the export', 'export-went'], ['is my work safe', 'unsaved'],
      ['which are different from what I sent', 'changed-since'], ['are there photos waiting for my ok', 'held'], ['how do they look compared to before', 'before'], ['which ones are finished', 'left']] as const) expect(readWorkQuestion(text), text).toEqual({ about });
    expect(readWorkQuestion('what changed in photo 5')).toEqual({ about: 'one-photo', photo: 5, sent: false });
    for (const text of ['what size was the export', 'is this saved as PNG', 'where to save', 'when was it saved', 'do you see me', 'where did my picture go', 'how do I export', 'which pictures do I have open', 'do the rest', 'what about the rest'])
      expect(readWorkQuestion(text), text).toBeNull();
  });

  it('takes no word of the work for the name of a step', () => {
    for (const text of ['what did we get done', 'what did I send yesterday']) expect(readWorkQuestion(text)?.about, text).not.toBe('named');
    expect(readWorkTakeBack('undo the previous step')).toMatchObject({ steps: 1 });
  });

  it('hears runs of photos and pairs of steps', () => {
    expect(readWorkTakeBack('undo that for photos 1 to 3')).toMatchObject({ steps: 1, photos: [1, 2, 3] });
    expect(readWorkTakeBack('undo the first two photos')).toMatchObject({ steps: 1, photos: [1, 2] });
    expect(readWorkTakeBack('revert photo 2 and photo 5')).toMatchObject({ photos: [2, 5] });
    expect(readWorkTakeBack('undo it but not for the last two')).toMatchObject({ photos: 'all', except: [-2, -1] });
    for (const text of ['undo both', 'undo twice', 'go two steps back']) expect(readWorkTakeBack(text), text).toMatchObject({ steps: 2, photos: 'all' });
  });

  it('never takes back more than was meant', () => {
    expect(readWorkTakeBack('too sharp, undo it')).toMatchObject({ steps: 1, photos: 'all' });
    expect(readWorkTakeBack('I liked photo 2 better before, undo it')).toBeNull();
    expect(readWorkTakeBack('revert all of them')).toMatchObject({ steps: 1, photos: 'all' });
    expect(readWorkTakeBack('cancel it')).toBeNull();
  });
});
