import type { Stage } from '../stage';
import type { Clip, Still, Take } from './types';

const tile = (s: Stage, name: string) => s.page.locator('[data-filter-tile]').filter({ has: s.page.getByText(name, { exact: true }) });

async function wallComplete(s: Stage): Promise<void> {
  await s.page.waitForFunction(() => {
    const tiles = [...document.querySelectorAll('[data-filter-tile]')];
    return tiles.length > 50 && tiles.filter((entry) => !entry.querySelector('canvas')).length <= 1;
  }, null, { timeout: 60_000 });
  await s.pause(450);
}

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

export const clips: Record<string, Clip> = {};
