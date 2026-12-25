// Looks and live adjustments on the mountain lake, and the README's first picture.
import type { Stage } from '../stage';
import { ASIDE } from './hand';
import type { Clip, Still, Take } from './types';

/** Turns the wheel over the Adjust panel the way a hand does, in small steps. */
async function scrollPanel(s: Stage, distance: number): Promise<void> {
  for (let step = 0; step < 10; step += 1) {
    await s.page.mouse.wheel(0, distance / 10);
    await s.pause(30);
  }
  await s.pause(150);
}

const look = (s: Stage, name: string) => s.role('button', new RegExp(`^Apply ${name}`));

/** The peak, its reflection and the sliders. */
const SLIDERS = { x: 440, y: 275, width: 840 };

export const takes: Record<string, Take> = {
  /** Looks change the photo as the pointer passes over them; then its colours follow two sliders. */
  looks: {
    scheme: 'dark',
    models: false,
    prepare: async (s) => {
      await s.openPhoto('alpine-lake');
      await s.idle();
      // Four rows of looks in view, so the panel sits still while the pointer passes over them.
      await s.hover({ x: 1136, y: 640 }, 0);
      await scrollPanel(s, 130);
      await s.hover(await s.photo(0.86, 0.62), 0);
      await s.idle();
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(350);
      for (const name of ['Cool Cinematic', 'B&W Film', 'Teal & Orange']) {
        await s.hover(look(s, name), 550);
        await s.page.locator('[data-look-previewing="true"]', { hasText: name }).waitFor({ timeout: 5000 });
        await s.pause(520);
        await s.mark(name);
      }
      await s.click(look(s, 'Teal & Orange'), 100);
      await s.pause(500);
      await s.mark('chosen');
      await scrollPanel(s, -130);
      await s.click(s.role('button', /^Show the effects in/), 500);
      await s.role('slider', 'Balance').waitFor();
      await s.pause(200);
      await s.mark('balance');
      await s.slide(s.role('slider', 'Balance'), [0.04, 0.72], 900, 150);
      await s.mark('balanced');
      await scrollPanel(s, 110);
      await s.click(s.page.getByText('Vibrance', { exact: true }).last(), 450);
      await s.role('slider', 'Vibrance').waitFor();
      await s.pause(250);
      await s.mark('vibrance');
      await s.slide(s.role('slider', 'Vibrance'), [0.92], 1000, 150);
      await s.mark('finished');
      await s.pause(1900);
    },
  },
  /** A headline is typed over the evening lake, goes behind the mountain with one press on it, and rises from there. */
  peak: {
    scheme: 'dark',
    models: true,
    prepare: async (s) => {
      await s.openPhoto('alpine-lake');
      await s.idle();
      await evening(s);
      await s.key('t');
      await s.pause(500);
      await s.click(s.role('button', 'Hints off'), 0);
      await setNumber(s, 'Text font size', 340);
      await s.page.getByText('Hints are off').waitFor({ state: 'hidden' });
      await s.hover(ASIDE, 0);
      await s.idle();
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(400);
      await s.mark('dusk', await s.photoBox());
      await s.click(await s.photo(0.056, 0.32), 800);
      await s.mark('type');
      await s.type('STILLWATER', 85);
      await s.mark('typed');
      await s.pause(350);
      await s.key('Meta+Enter');
      await s.pause(500);
      const letter = await s.photo(0.105, 0.42);
      await s.hover(letter, 450);
      await s.page.mouse.click(letter.x, letter.y, { button: 'right' });
      await s.pause(600);
      await s.mark('menu');
      await s.click(s.role('menuitem', /^Put Behind/), 600, { fx: 0.3 });
      await s.pause(300);
      await s.mark('press');
      await s.click(await s.photo(0.62, 0.42), 900);
      await s.mark('pressed');
      await s.page.getByText('The layer now stands behind it').first().waitFor({ timeout: 30_000 });
      await s.mark('behind');
      await s.pause(700);
      // It rises from behind the mountain to where it stands in the first picture.
      await s.key('v');
      await s.hover(letter, 700);
      await s.pause(200);
      await s.mark('raise');
      await s.drag([letter, { x: letter.x, y: letter.y - 75 }], 1300);
      await s.mark('raised');
      await s.pause(400);
      await s.key('h');
      await s.hover(ASIDE, 800);
      await s.mark('done');
      await s.page.getByText('The layer now stands behind it').first().waitFor({ state: 'hidden', timeout: 30_000 });
      await s.pause(400);
      await s.mark('clear');
      await s.pause(2400);
    },
  },
};

/** Types a value into a labelled field and applies it. */
async function setField(s: Stage, label: string | RegExp, value: number): Promise<void> {
  await s.page.getByLabel(label, typeof label === 'string' ? { exact: true } : {}).last().click({ clickCount: 3 });
  await s.type(value.toString(), 0);
  await s.key('Enter');
  await s.pause(250);
}

/** The same in the bar of the tool in hand. */
async function setNumber(s: Stage, label: string, value: number): Promise<void> {
  await s.click(s.role('spinbutton', label), 0);
  await s.key('Meta+a');
  await s.type(value.toString(), 0);
  await s.key('Enter');
  await s.pause(300);
}

async function addAdjustment(s: Stage, kind: string, name: string): Promise<void> {
  await s.click(s.role('button', 'New adjustment layer'), 0);
  await s.click(s.role('menuitem', kind), 0);
  await s.pause(700);
  await rename(s, kind, name);
}

async function rename(s: Stage, layer: string, name: string): Promise<void> {
  await s.doubleClick(s.anchor('layers-panel').getByText(layer, { exact: true }).first(), 0);
  await s.pause(250);
  await s.key('Meta+a');
  await s.type(name, 0);
  await s.key('Enter');
  await s.pause(300);
  await s.tidy();
}

/** Off camera: the lake graded to dusk with one slider and one curve, and white as the color for words. */
async function evening(s: Stage): Promise<void> {
  await s.click(s.role('button', 'Add'), 0);
  await s.pause(500);
  await s.type('vibrance', 0);
  await s.pause(500);
  await s.key('Enter');
  await s.slide(s.role('slider', 'Vibrance'), [0.72], 200, 0);
  await addAdjustment(s, 'Curves', 'Dusk');
  const curve = await s.box(s.page.getByLabel('Curve editor'));
  const at = (x: number, y: number) => ({ x: curve.x + curve.width * x, y: curve.y + curve.height * y });
  await s.drag([at(0.75, 0.25), at(0.75, 0.42)], 300);
  await s.drag([at(0.25, 0.8), at(0.25, 0.8)], 100);
  await s.tidy();
  // White words: the text tool takes the foreground color.
  await s.click(s.role('button', /^Swap/), 0);
}

interface Words { readonly text: string; readonly size: number; readonly weight: number; readonly x: number; readonly y: number }

async function addWords(s: Stage, words: Words): Promise<void> {
  await s.tidy();
  await s.click(s.role('button', /^Text tool/), 0);
  await s.click(await s.photo(0.1, 0.62), 0);
  await s.pause(300);
  await s.type(words.text, 0);
  await s.key('Meta+Enter');
  await s.pause(600);
  await s.click(s.role('button', /^Move tool/), 0);
  await s.pause(400);
  const hints = s.role('button', 'Hints off');
  if (await hints.isVisible()) await s.click(hints, 0);
  await setField(s, 'Size', words.size);
  await setField(s, 'Weight', words.weight);
  await setField(s, /^Set X position/, words.x);
  await setField(s, /^Set Y position/, words.y);
  await s.tidy();
}

/** Right-click on the words, Put Behind…, then a press on what stands in front. */
async function putBehind(s: Stage, words: { x: number; y: number }, front: { x: number; y: number }): Promise<void> {
  await s.page.mouse.click(words.x, words.y, { button: 'right' });
  await s.click(s.role('menuitem', /^Put Behind/), 0);
  await s.page.getByText('Press what should stand in front').first().waitFor();
  await s.click(front, 0);
  await s.page.getByText('The layer now stands behind it').first().waitFor({ timeout: 30_000 });
  await s.tidy();
  await s.pause(400);
}

export const stills: Record<string, Still> = {
  /** The first picture of the README: a headline behind the peak, graded with one adjustment layer. */
  editor: {
    file: 'readme-editor-layers.jpg',
    models: true,
    prepare: async (s) => {
      await s.openPhoto('alpine-lake');
      await s.idle();
      await evening(s);
      await addWords(s, { text: 'First light on the lake', size: 64, weight: 500, x: 150, y: 205 });
      await addWords(s, { text: 'STILLWATER', size: 340, weight: 800, x: 140, y: 305 });
      await putBehind(s, await s.photo(0.15, 0.26), await s.photo(0.62, 0.42));
      await s.click(s.role('button', 'Collapse group'), 0);
      await s.click(s.anchor('layers-panel').getByText('Dusk', { exact: true }).first(), 0);
      // The whole curve in view, from its channels down to its points: the Layers panel has room to spare.
      const divider = await s.point(s.page.getByRole('separator', { name: /^Resize panel groups/ }));
      await s.drag([divider, { x: divider.x, y: divider.y - 22 }], 300);
      await s.hover({ x: divider.x, y: 620 }, 0);
      await scrollPanel(s, 5);
      await s.page.getByText('Hints are off').waitFor({ state: 'hidden' });
      await s.idle();
      await s.tidy();
    },
  },
};

export const clips: Record<string, Clip> = {
  looks: { file: 'clip-looks.webp', width: 1280, fps: 12, quality: 64, segments: [
    // Hard cuts between views: a gliding camera costs a .webp more than everything else in it.
    { take: 'looks', from: 'start+0.2', to: 'chosen' },
    { take: 'looks', from: 'chosen', to: 'balance', seconds: 1.2 },
    { take: 'looks', from: 'balance+0.1', to: 'balanced', seconds: 2.2, view: SLIDERS },
    { take: 'looks', from: 'vibrance-0.3', to: 'finished', seconds: 1.9, view: SLIDERS },
    { take: 'looks', from: 'finished+0.1', to: 'end' },
  ] },
};
