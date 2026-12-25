// Make Shop-Ready: a project of eight product photos, and one photo in the editor.
import type { Stage } from '../stage';
import { menu } from './hand';
import type { Clip, Still, Take } from './types';

/** Products on plain grounds, in an order that keeps like colours and shapes apart. */
const SHELF = [
  ['navy-backpack', 'Navy backpack'], ['cat-vase', 'Ribbed vase'], ['coral-shoe', 'Coral runner'], ['clay-mug', 'Clay mug'],
  ['cat-sneaker', 'White sneaker'], ['cat-mug', 'Speckled mug'], ['cream-headphones', 'Cream headphones'], ['ribbed-vase', 'Bottle vase'],
] as const;

const tile = (s: Stage, title: string) => s.page.getByRole('gridcell').filter({ hasText: title }).locator('img').first();

export const takes: Record<string, Take> = {
  /** Eight product photos go on white, the same size, with a soft shadow. */
  shop: {
    scheme: 'dark',
    models: true,
    prepare: async (s) => {
      await s.photoProject({ name: 'Spring collection', photos: SHELF });
      await s.click(s.role('button', 'Not Now'), 0);
      await s.click(s.role('button', 'View'), 0);
      await s.click(s.role('button', 'Large'), 0);
      await s.key('Escape');
      await s.idle();
      await s.hover({ x: 1000, y: 215 }, 0);
      await s.tidy();
      await s.pause(800);
    },
    play: async (s) => {
      await s.pause(500);
      await s.mark('menu');
      await s.click(s.role('button', 'Project options'), 700);
      await s.pause(350);
      await s.click(s.role('menuitem', /^Make Shop-Ready/), 700);
      await s.mark('run');
      await s.pause(1500);
      await s.mark('running');
      await s.page.locator('[data-project-shop-ready="done"]').waitFor({ timeout: 60_000 });
      const held = s.page.getByText(/ left as (it was|they were)$/).first();
      if (await held.isVisible()) throw new Error(`Make Shop-Ready did not make all of them: ${await held.innerText()}.`);
      await s.mark('made');
      await s.pause(1200);
      await s.click(s.role('button', 'Show Before'), 900);
      await s.pause(250);
      await s.mark('before');
      await s.pause(1200);
      await s.click(s.role('button', 'Show Before'), 100);
      await s.pause(250);
      await s.mark('after');
      await s.pause(1300);
      await s.click(s.role('button', 'Done'), 800);
      await s.hover({ x: 700, y: 122 }, 600);
      await s.mark('done');
      await s.pause(500);
      // The made photos are square, so their rows are taller: a short scroll, to where the first row stands close under the bar, shows all eight.
      const [row, bar] = [await s.box(tile(s, SHELF[0][1])), await s.box(s.page.getByPlaceholder('Find a photo…'))];
      const way = row.y - bar.y - bar.height - 16;
      for (let step = 0; step < 10; step += 1) { await s.page.mouse.wheel(0, way / 10); await s.pause(30); }
      await s.pause(500);
      await s.mark('grid');
      await s.pause(2600);
      for (const [, title] of SHELF) await s.mark(title, await s.box(tile(s, title)));
    },
  },

  /** One photo made shop-ready in the editor; its card switches the white background off and on. */
  shopone: {
    scheme: 'dark',
    models: true,
    prepare: async (s) => {
      await s.openPhoto('navy-backpack');
      await s.idle();
      await s.hover(await s.photo(0.5, 0.3), 0);
      await s.tidy();
      await s.pause(600);
    },
    play: async (s) => {
      await s.pause(600);
      await s.mark('menu');
      await menu(s, 'Image', /^Make Shop-Ready/);
      await s.mark('run');
      await s.page.locator('[data-shop-ready-card="done"]').waitFor({ timeout: 60_000 });
      await s.pause(600);
      await s.mark('made');
      await s.pause(1000);
      const background = s.role('switch', 'Background');
      await s.click(background, 900);
      await s.pause(250);
      await s.mark('off');
      await s.pause(1100);
      await s.click(background, 100);
      await s.pause(250);
      await s.mark('on');
      await s.pause(2600);
    },
  },
};

export const stills: Record<string, Still> = {};

/** The dialog, and the grid of eight. */
const DIALOG = { x: 165, y: 110, width: 950 };
const GRID = { x: 170, y: 100, width: 1110 };

export const clips: Record<string, Clip> = {
  shop: {
    file: 'clip-shop-ready.webp', width: 1280, fps: 15,
    segments: [
      { take: 'shop', from: 'start+0.3', to: 'run+0.3' },
      { take: 'shop', from: 'run+0.35', to: 'made+0.4', seconds: 1.1, view: DIALOG },
      { take: 'shop', from: 'made+0.9', to: 'after+0.8', view: DIALOG },
      { take: 'shop', from: 'done+0.1', to: 'end', view: GRID },
    ],
  },
};
