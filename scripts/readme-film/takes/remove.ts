// The passer-by far down the beach is taken out with a loose lasso and Content-Aware Fill, on the device.
import type { Stage } from '../stage';
import type { Clip, Still, Take } from './types';

type Loop = readonly (readonly [number, number])[];

/** Loose around the walker and the reflection, closer at the legs, so the tip of the sand stays the photo's own. */
const WALKER: Loop = [[0.243, 0.245], [0.228, 0.275], [0.222, 0.32], [0.222, 0.345], [0.234, 0.352], [0.234, 0.37], [0.226, 0.38], [0.232, 0.396], [0.256, 0.394], [0.258, 0.375], [0.254, 0.36], [0.256, 0.335], [0.263, 0.32], [0.258, 0.27]];

const fill = (s: Stage) => s.role('button', /^Run Content-Aware Fill/);

async function lasso(s: Stage, loop: Loop, ms: number): Promise<void> {
  await s.drag(await Promise.all([...loop, loop[0]!].map(([x, y]) => s.photo(x, y))), ms);
}

export const takes: Record<string, Take> = {
  remove: {
    scheme: 'dark',
    models: false,
    prepare: async (s) => {
      await s.openPhoto('beach-dog');
      await s.idle();
      await s.click(s.role('button', /^Lasso tool/), 0);
      await s.click(s.role('button', 'Close this hint'), 0);
      await s.hover(await s.photo(0.31, 0.2), 0);
      await s.pause(500);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(500);
      await s.mark('lasso');
      await lasso(s, WALKER, 2200);
      await s.pause(500);
      await s.mark('area');
      // Pressed on arrival: a moment later its tip would come up and go again at once.
      await s.hover(fill(s), 700);
      await s.mark('press');
      await s.click(fill(s), 0);
      await s.idle(120_000, 200);
      await s.mark('filled');
      await s.pause(500);
      await s.click(s.role('button', 'Deselect'), 600);
      await s.hover(await s.photo(0.33, 0.62), 500);
      await s.mark('clean');
      await s.pause(1500);
      await s.click(s.role('button', 'Show Before and After'), 900);
      await s.pause(500);
      await s.mark('compare');
      const middle = await s.photo(0.5, 0.5);
      const left = await s.photo(0, 0.5);
      await s.hover(middle, 700);
      await s.pause(400);
      await s.mark('wipe');
      await s.drag([middle, left], 1800);
      await s.mark('wiped');
      await s.pause(2000);
    },
  },
};

export const stills: Record<string, Still> = {};

export const clips: Record<string, Clip> = {
  remove: {
    file: 'clip-remove-person.webp', width: 1280, fps: 15, quality: 72,
    segments: [
      { take: 'remove', from: 'start', to: 'lasso' },
      { take: 'remove', from: 'lasso+0.1', to: 'area', seconds: 3, view: { x: 120, y: 185, width: 480 } },
      { take: 'remove', from: 'area+0.1', to: 'filled+0.5', view: { x: 52, y: 168, width: 880 } },
      { take: 'remove', from: 'clean', to: 'clean+1.4', view: { x: 120, y: 185, width: 480 } },
      { take: 'remove', from: 'compare', to: 'wipe' },
      { take: 'remove', from: 'wipe', to: 'wiped', seconds: 2.2 },
      { take: 'remove', from: 'wiped', to: 'end' },
    ],
  },
};
