// Ask, on this device: one click marks the shoe, one sentence gives it a new colour.
import type { Clip, Still, Take } from './types';

const SHOE = [0.5, 0.5] as const;
/** On the empty canvas under the photo, where the pointer outlines nothing. */
const REST = { x: 640, y: 700 };

export const takes: Record<string, Take> = {
  recolour: {
    scheme: 'dark',
    models: true,
    prepare: async (s) => {
      await s.openPhoto('coral-shoe', { ask: 'open', workspace: 'simple' });
      await s.idle();
      // Mark and clear once, so the model has already read the photo when the camera starts.
      await s.click(await s.photo(...SHOE), 0);
      await s.page.getByText('This Area').first().waitFor({ timeout: 60_000 });
      await s.click(s.role('button', 'Clear area'), 0);
      await s.pause(3000);
      await s.hover(REST, 0);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(300);
      await s.click(await s.photo(...SHOE), 450);
      await s.page.getByText('This Area').first().waitFor({ timeout: 60_000 });
      await s.mark('marked');
      await s.pause(900);
      await s.click(s.anchor('ask-composer'), 500);
      await s.mark('type');
      await s.type('make it blue', 60);
      await s.pause(250);
      await s.mark('send');
      await s.click(s.anchor('ask-send'), 350);
      await s.role('button', 'Keep').waitFor({ timeout: 60_000 });
      await s.mark('draft');
      await s.pause(700);
      const divider = await s.point(s.role('slider', 'Compare before and after'));
      const [left, right] = await Promise.all([s.photo(0.08, 0.5), s.photo(0.8, 0.5)]);
      await s.hover(divider, 500);
      await s.mark('compare');
      await s.page.mouse.down();
      await s.pointer.to(right.x, divider.y, 850);
      await s.mark('turn');
      await s.pointer.to(left.x, divider.y, 850);
      await s.mark('compared');
      await s.page.mouse.up();
      await s.click(s.role('button', 'Keep'), 500);
      await s.mark('keep');
      await s.pause(700);
      await s.click(s.role('button', 'Clear area'), 400);
      await s.mark('clear');
      await s.pause(300);
      await s.hover(REST, 400);
      await s.mark('last');
      await s.pause(2600);
      await s.mark('blue', await s.photoBox());
    },
  },
};

export const stills: Record<string, Still> = {};

/** The photo with a thin margin, and the words beside the shoe. */
const PHOTO = { x: 56, y: 192, width: 800 };
const WORDS = { x: 380, y: 234, width: 860 };

export const clips: Record<string, Clip> = {
  recolour: {
    file: 'clip-recolour.webp', width: 1280, fps: 15,
    segments: [
      { take: 'recolour', from: 'start', to: 'marked+1' },
      { take: 'recolour', from: 'type+0.15', to: 'send+0.5', view: WORDS },
      { take: 'recolour', from: 'draft+0.05', to: 'draft+1.2' },
      { take: 'recolour', from: 'compare', to: 'compared', view: PHOTO },
      { take: 'recolour', from: 'compared+0.2', to: 'keep+0.6' },
      { take: 'recolour', from: 'last', to: 'last+2.2', view: PHOTO },
    ],
  },
};
