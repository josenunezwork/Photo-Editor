import { describe, expect, it, vi } from 'vitest';

import type { RoadJob } from '@/lib/automation/askRoad/road';
import { WriterError, type WriterTrouble } from '@/lib/automation/program/writeProgram';

import { isHardWish, openStrongest, sizeOfWish, strongestFirst } from './whoLeads';

const never = new AbortController().signal;
/** The strongest model ends like this, the usual one answers. */
const writer = (code: WriterTrouble, until?: number) => vi.fn<RoadJob['write']>((_prompt, _pictures, who) => (who === 'large' ? Promise.reject(new WriterError(code, undefined, until)) : Promise.resolve('a program')));

it.each<[WriterTrouble, RegExp]>([['plan-used-up', /no Claude Opus left for now\. It starts again .* Claude Sonnet went on/u], ['failed', /Claude Opus gave no answer, so Claude Sonnet went on/u], ['timeout', /Claude Opus gave no answer/u]])('without an answer of the strongest model (%s) the usual one writes this program and all after it, and the person hears it once', async (code, told) => {
  const says: string[] = [], write = writer(code, Date.now() + 3_600_000), led = strongestFirst(write, openStrongest((words) => { says.push(words); }));
  expect([await led('a', [], 'small', never), await led('b', [], 'large', never)]).toEqual(['a program', 'a program']);
  expect(write.mock.calls.map(([prompt, , who]) => [prompt, who])).toEqual([['a', 'large'], ['a', 'small'], ['b', 'small']]);
  expect(says).toEqual([expect.stringMatching(told)]);
});

it('asks nobody else after Stop, without the consent, or when nothing can be reached', async () => {
  for (const code of ['cancelled', 'consent', 'offline', 'changed'] as const) {
    const write = writer(code), tell = vi.fn();
    await expect(strongestFirst(write, openStrongest(tell))('a', [], 'small', never)).rejects.toMatchObject({ code });
    expect([write.mock.calls.length, tell.mock.calls.length]).toEqual([1, 0]);
  }
  const write = writer('failed');
  await expect(strongestFirst(write, openStrongest(vi.fn()))('a', [], 'small', AbortSignal.abort())).rejects.toMatchObject({ code: 'failed' });
  expect(write).toHaveBeenCalledTimes(1);
});

describe('how much a wish asks of who writes it', () => {
  it.each([
    ['one part in another color', ['turn the bag a deep red', 'das Fahrrad auf gelb umfärben', 'Die Kissen in Senfgelb, das Sofa so lassen', 'El respaldo en verde oscuro, las patas igual', 'Les coussins en vert, le reste ne change pas']],
    ['something away', ['White background without the hand', 'lose the price tag', "I don't want the sticker on it", 'rub out the power lines', 'Die Steckdose hinter dem Sessel bitte wegretuschieren', 'Quita el cable de la pared', 'Efface la main qui tient le flacon']],
    ['lettering on a thing', ['Swap the wording on the jar for Wild Honey', 'Make the label say Lemon instead of Lime', 'Schreib FRISCH rings um den Becher', 'Auf dem Schild steht noch Sommer, mach da Winter draus', 'Cambia el nombre de la etiqueta', "Sur l'étiquette remplace 'fraise' par 'abricot'", 'Our slogan in a curve around the rim']],
    ['a made thing with several parts', ['A flyer with this photo, a headline and our opening hours', 'Mach eine Collage aus den Fotos', 'Haz un cartel con la foto, la fecha y el precio', 'Une affiche avec les deux bougies et le titre Hiver', 'Each thing on its own layer']],
    ['a repair', ['The handle is chipped, mend it', 'fix the chip on the rim', 'Den Kratzer auf der Tasche bitte wegmachen', 'La taza tiene una grieta', 'Il y a une tache sur le tissu']],
    ['several that match, or several of one', ['These should look like one set, all in the same light', 'Alle drei im gleichen Stil', 'Las tres fotos con la misma luz', 'Je voudrais trois versions de cette photo', 'I want a square and a tall version', 'copy the look of the first onto the others']],
    ['a thing in a scene', ['Put the candle on a table by the window', 'Stell die Tasse auf einen Holztisch', 'Pon la silla en un salón moderno', 'Mets la théière sur une table de jardin']],
  ])('%s is hard, in four languages', (_kind, wishes) => { expect(wishes.filter((wish) => sizeOfWish(wish) !== 'hard')).toEqual([]); });

  it('what is plainly small stays small, whatever else is said with it', () => {
    expect(['crop it square so the table is gone', 'just make it 1500 pixels wide', 'just add a thin border', 'take the frame off', 'White background without shadow', 'make it black and white', 'rustic wooden bowl on plain white', 'stainless steel pan, white background', 'Banner 3:1, bag on the right so I can put text there later',
      'Bitte auf 1200 mal 1200 Pixel verkleinern', 'Weinglas auf weißem Hintergrund', 'Das Bild ist zu dunkel, etwas aufhellen', 'Endereza la foto, está torcida', 'quita el fondo', 'Fondo gris claro, liso', 'Recadre en 4:5', 'Ajoute une bordure blanche fine'].filter((wish) => isHardWish(wish))).toEqual([]);
  });

  it('does not read the name of a file, the words that are to be written, or what shall not be done', () => {
    expect(['make scratch.jpg warmer', 'export remove-person-red.jpg as webp', 'Schreib Ohne Zucker unten', "type 'get rid of the blues' under the picture", 'put the text Paint the town red on it', 'Text dazu: „Weg mit den alten Sachen“', 'brighter but do not remove anything', 'Hintergrund weiß, aber nichts entfernen', 'más claro, sin quitar nada', "plus clair, n'enlève rien", 'red mug, white background'].filter((wish) => isHardWish(wish))).toEqual([]);
    expect(['write SALE at the top and remove the cable', 'make mug.jpg lose the price tag'].map(sizeOfWish)).toEqual(['hard', 'hard']);
  });

  it('takes an order in a word it does not know for no small one', () => { expect(['yeet the logo sticker', 'yeet the hanger', 'a logo sticker'].map(sizeOfWish)).toEqual(['unsure', 'unsure', 'small']); });

  it('takes a nod after a wish for as hard as that was', () => {
    expect([isHardWish('A bit less', 'brighter please'), isHardWish('A bit less', 'remove the cable'), isHardWish('A bit less'), isHardWish('now remove the cable', 'brighter please')]).toEqual([false, true, true, true]);
  });

  it('a small thing asked first hides no hard one after it', () => { expect(['crop it and take the person out', 'White background, square, and remove the cup', 'brighten it and make the handle blue', 'Quadratisch und den Kratzer entfernen'].map(sizeOfWish)).toEqual(['hard', 'hard', 'hard', 'hard']); });

  it('what no word is known of goes to the strongest model, and a mark of somebody else to the way that says so first', () => {
    expect(['背景を海にして', 'make it like the last one'].map((wish) => [sizeOfWish(wish), isHardWish(wish)])).toEqual([['unsure', true], ['unsure', true]]);
    expect(isHardWish('remove the watermark')).toBe(false);
  });
});
