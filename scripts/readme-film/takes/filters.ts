// Every filter as a picture of the open photo; Glow is picked, turned up, and switched off and on again.
import type { Stage } from '../stage';
import type { Clip, Still, Take } from './types';

const tile = (s: Stage, name: string) => s.page.locator('[data-filter-tile]').filter({ has: s.page.getByText(name, { exact: true }) });

/** The tiles have their pictures, the ones below the fold included. Smooth Skin has none where there is no face. */
async function wallComplete(s: Stage): Promise<void> {
  await s.page.waitForFunction(() => {
    const tiles = [...document.querySelectorAll('[data-filter-tile]')];
    return tiles.length > 50 && tiles.filter((entry) => !entry.querySelector('canvas')).length <= 1;
  }, null, { timeout: 60_000 });
  await s.pause(450);
}

/** Rolls the wall down, or up again, in the small steps of a hand on a wheel. */
async function roll(s: Stage, distance: 54 | -54): Promise<void> {
  for (let step = 0; step < 8; step += 1) {
    await s.page.mouse.wheel(0, distance);
    await s.pause(45);
  }
}

export const takes: Record<string, Take> = {
  filters: {
    scheme: 'dark',
    models: false,
    prepare: async (s) => {
      await s.openPhoto('city-rain');
      await s.idle();
      await s.hover(await s.photo(0.45, 0.3), 0);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(350);
      await s.click(s.role('menuitem', 'Filter'), 450);
      await s.pause(200);
      await s.mark('menu');
      await s.click(s.role('menuitem', /^All Filters/), 350, { fx: 0.3 });
      await s.mark('opening');
      await wallComplete(s);
      await s.mark('wall');
      await s.pause(600);
      await s.hover({ x: 640, y: 420 }, 600);
      await s.pause(300);
      await s.mark('scroll');
      await roll(s, 54);
      await s.pause(900);
      await s.mark('strong');
      await roll(s, -54);
      await s.pause(350);
      await s.hover(tile(s, 'Light Leak'), 450);
      await s.pause(250);
      await s.hover(tile(s, 'Glow'), 500);
      await s.pause(250);
      await s.mark('pick');
      await s.click(tile(s, 'Glow'), 0);
      await s.role('slider', 'Strength').waitFor();
      await s.pause(700);
      await s.mark('glow');
      await s.slide(s.role('slider', 'Strength'), [0.92], 1100);
      await s.pause(300);
      await s.mark('eye');
      const eye = s.role('button', /^(Hide|Show) selected “Glow”/);
      await s.click(eye, 500);
      await s.pause(200);
      await s.mark('off');
      await s.pause(700);
      await s.click(eye, 0);
      await s.pause(300);
      await s.mark('on');
      await s.pause(1900);
    },
  },
};

export const stills: Record<string, Still> = {};

const WALL = { x: 211, y: 60, width: 860 };
const PANEL = { x: 280, y: 150, width: 1000 };

// Views change with a gap of more than 0.05 s in the take: a smaller one makes the camera glide, which cost 900 kB here.
export const clips: Record<string, Clip> = {
  filters: {
    file: 'clip-filters.webp', width: 1280, fps: 12, quality: 52, segments: [
      { take: 'filters', from: 'start', to: 'opening' },
      // A whole wall of small pictures on the move is heavy, so it rolls down quickly and its way back up is left out.
      { take: 'filters', from: 'wall', to: 'scroll' },
      { take: 'filters', from: 'scroll', to: 'scroll+0.75', seconds: 0.5 },
      { take: 'filters', from: 'scroll+0.75', to: 'strong' },
      { take: 'filters', from: 'pick-1.5', to: 'pick', view: WALL },
      { take: 'filters', from: 'glow+0.35', to: 'eye', seconds: 1.3, view: PANEL },
      { take: 'filters', from: 'eye', to: 'end', view: PANEL },
    ],
  },
};
