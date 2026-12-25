// Smooth Skin on a portrait: it finds the skin, evens out blotches and shine, and leaves pores, eyes and hair alone.
import type { Stage } from '../stage';
import { command } from './hand';
import type { Clip, Still, Take } from './types';

const smoothing = (s: Stage) => s.role('slider', 'Smoothing');

/** 100 % with the face beside the panel, so one close view holds both. */
async function closeOnFace(s: Stage): Promise<void> {
  await s.key('Meta+1');
  await s.idle();
  const face = await s.photo(0.6, 0.42);
  const middle = { x: 500, y: 430 };
  const wanted = { x: 655, y: 430 };
  await s.page.keyboard.down('Space');
  await s.drag([middle, { x: middle.x + wanted.x - face.x, y: middle.y + wanted.y - face.y }], 300);
  await s.page.keyboard.up('Space');
  await s.idle();
}

export const takes: Record<string, Take> = {
  skin: {
    scheme: 'dark',
    models: true,
    prepare: async (s) => {
      await s.openPhoto('portrait-day');
      await s.idle();
      await closeOnFace(s);
      await s.hover({ x: 330, y: 150 }, 0);
      await s.tidy();
      await s.pause(500);
    },
    play: async (s) => {
      await s.pause(300);
      await s.click(s.role('menuitem', 'Filter'), 450);
      await s.pause(250);
      await s.hover(s.role('menuitem', 'Blur'), 400, { fx: 0.4 });
      await s.pause(350);
      await s.mark('menu');
      await s.click(s.role('menuitem', /^Smooth Skin/), 700, { fx: 0.3 });
      await s.mark('finding');
      await smoothing(s).waitFor({ timeout: 20_000 });
      await s.idle(60_000, 200);
      await s.mark('found');
      await s.pause(700);
      await s.mark('slider');
      await s.slide(smoothing(s), [0.02, 0.98, 0.7], 900, 300);
      await s.pause(300);
      await s.mark('set');
      await s.click(s.role('button', 'Show Before and After'), 800);
      await s.pause(500);
      await s.mark('compare');
      const handle = await s.point(s.page.getByRole('slider', { name: /before/i }).locator('visible=true').first());
      const at = (x: number) => ({ x, y: handle.y });
      await s.hover(handle, 600);
      await s.mark('grab');
      // One drag there and back: the photo as it was opened comes in over the face, then goes.
      await s.drag([handle, at(890)], 900);
      await s.mark('before');
      await s.pause(350);
      await s.drag([at(890), at(420)], 2200);
      await s.mark('after');
      await s.click(s.role('button', /Before and After$/), 700);
      await s.hover({ x: 960, y: 650 }, 400);
      await s.mark('done');
      await s.pause(2000);
    },
  },
  /** The brush in Color mode on a cut-out mug: strokes run past its edge, the colour stays inside. For the long video. */
  brushmode: {
    scheme: 'dark',
    models: true,
    prepare: async (s) => {
      await s.openPhoto('clay-mug');
      await s.idle();
      await command(s, 'Subject');
      const keep = s.role('button', 'Keep Selection');
      await s.role('button', /Mask from Selection|Keep Selection/).waitFor({ timeout: 15_000 });
      if (await keep.isVisible()) await s.click(keep, 0);
      await s.idle();
      await s.key('Meta+j');
      await s.idle();
      await s.key('Meta+d');
      // Subject takes a bit of the shadow under the mug's right side; the Eraser goes along outside the mug.
      await s.key('e');
      await s.drag(await Promise.all([[0.56, 0.808], [0.618, 0.787], [0.657, 0.76], [0.69, 0.725]].map(([x, y]) => s.photo(x!, y!))), 400);
      await s.idle();
      await s.key('b');
      await s.key('/');
      await s.pause(300);
      await s.click({ x: 18, y: 710 }, 0);
      await s.pause(600);
      const hex = s.page.locator('[data-color-picker-hex], #color-panel-active-hex').locator('visible=true').first();
      await hex.fill('#4C7A80', { timeout: 5000 });
      await s.key('Enter');
      await s.key('Escape');
      await s.click(s.role('button', 'Close this hint'), 0);
      for (let step = 0; step < 17; step += 1) await s.key(']');
      await s.hover(await s.photo(0.2, 0.3), 0);
      await s.tidy();
      await s.pause(1200);
    },
    play: async (s) => {
      await s.pause(300);
      await s.click(s.role('combobox', 'Tool blend mode'), 500);
      await s.pause(300);
      await s.mark('modes');
      await s.click(s.role('option', 'Color'), 400);
      await s.pause(200);
      await s.mark('color');
      const rows = [0.29, 0.4, 0.51, 0.62, 0.73, 0.8].flatMap((y, row): [number, number][] => (row % 2 === 0 ? [[0.24, y], [0.92, y]] : [[0.92, y], [0.24, y]]));
      const path = await Promise.all(rows.map(([x, y]) => s.photo(x, y)));
      await s.hover(path[0]!, 500);
      await s.mark('paint');
      await s.drag(path, 3000);
      await s.mark('painted');
      await s.hover(await s.photo(0.15, 0.85), 500);
      await s.pause(1500);
    },
  },
};

export const stills: Record<string, Still> = {};

/** The face with the slider beside it. */
const PANEL = { x: 420, y: 172, width: 860 };
/** The photo with the Before and After labels in its corners. */
const COMPARE = { x: 53, y: 112, width: 936 };
const FACE = { x: 335, y: 215, width: 648 };

export const clips: Record<string, Clip> = {
  skin: { file: 'clip-smooth-skin.webp', width: 1280, fps: 15, quality: 72, segments: [
      { take: 'skin', from: 'start+0.4', to: 'found+0.2' },
      { take: 'skin', from: 'slider+0.85', to: 'set-0.1', view: PANEL },
      { take: 'skin', from: 'grab-0.15', to: 'after+0.15', view: COMPARE },
      { take: 'skin', from: 'done', to: 'done+1.85', view: FACE },
    ],
  },
};
