import { describe, expect, it } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { readNamedPhotos, readWhichAnswer } from './namedPhotos';

const photos = ['K101-mug-speckled', 'K102-mug-terracotta', 'K103-vase-white', 'K110-bottle-steel', 'K104-vase-tall'].map((name, at) => ({ id: String(at), name }));

describe('photos a wish names', () => {
  it.each([
    ['all the mugs on a white background', ['0', '1']], ['make the mugs brighter', ['0', '1']], ['only the vases, a bit darker', ['2', '4']],
    ['every mug on white', ['0', '1']], ['put all steel bottles on gray', ['3']], ['everything but the vases on a white background', ['0', '1', '3']],
  ])('%s', (words, ids) => { expect(readNamedPhotos(words, photos)?.ids).toEqual(ids); });
  it('asks too where no name says which photos are meant, unless the person chose them', () => {
    expect(readNamedPhotos('all the lamps on a white background', photos)).toMatchObject({ things: 'lamps', ids: [], total: 5 });
    expect(readNamedPhotos('all the lamps on a white background', photos, { chosen: true })).toBeNull();
    expect(readNamedPhotos('all the mugs on white', photos.slice(0, 2))?.ids).toEqual(['0', '1']);
    expect(readNamedPhotos('all the mugs on white', photos.slice(0, 1))).toBeNull();
  });
  it.each(['put them all on a white background', 'all the photos a bit brighter', 'make them all a lot brighter', 'all of them on white', 'every product on a white background', 'make all the backgrounds white', 'lift all the shadows',
    'remove the background', 'crop them all square', 'all a little warmer', 'make the whites whiter', 'sharper, all of them', 'only the dark ones brighter', 'make the colors stronger'])('asks nothing for "%s"', words => {
    expect(readNamedPhotos(words, photos)).toBeNull();
  });
  it('says the wish of the named photos so that this device can do it', () => {
    const onDevice = (words: string) => readNamedPhotos(words, photos)!.said.map(said => readAskSetRequest(said, { hasOpenDocument: false, availableSetCount: 5 })).some(read => read !== null && read.engineStepWords === null);
    expect(['all the mugs on a white background', 'put the mugs on a white background', 'make the mugs brighter', 'every mug a bit darker', 'everything but the vases on a white background', 'sharper, all the mugs'].filter(words => !onDevice(words))).toEqual([]);
  });
  it('takes the things in an open photo for no photos of the project', () => {
    expect(readNamedPhotos('brighten all the leaves', photos, { besidePhoto: true })).toBeNull();
    expect(readNamedPhotos('make the mug brighter', photos, { besidePhoto: true })).toBeNull();
    expect(readNamedPhotos('all the mugs brighter', photos, { besidePhoto: true })?.ids).toEqual(['0', '1']);
  });
  it('hears the answer', () => {
    const asked = readNamedPhotos('all the mugs on white', photos)!;
    expect(['only the mugs', 'yes', 'all of them', 'stop', 'make them darker'].map(said => readWhichAnswer(said, asked))).toEqual(['named', 'named', 'all', 'stop', null]);
  });
});
