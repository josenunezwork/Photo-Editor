import type { Locator } from '@playwright/test';

import type { Stage } from '../stage';
import { setField } from './hand';
import type { Clip, Still, Take } from './types';

async function soon(s: Stage, target: Locator, ms = 0, at?: { fx?: number; fy?: number }): Promise<void> {
  await target.waitFor({ timeout: 90_000 });
  await s.click(target, ms, at);
}

async function bigWord(s: Stage): Promise<void> {
  await s.openPhoto('coral-shoe');
  await s.idle();
  await s.key('t');
  await s.pause(400);
  await s.click(await s.photo(0.1, 0.12), 0);
  await s.pause(500);
  await s.type('VITAL', 20);
  await s.key('Meta+Enter');
  await s.pause(600);
  await soon(s, s.role('button', /^Text style/));
  await soon(s, s.role('button', /^Apply Poster/));
  await s.pause(700);
  await soon(s, s.role('button', /^Text color/));
  await soon(s, s.role('textbox', 'Hex'));
  await s.key('Meta+a');
  await s.type('ffffff', 10);
  await s.key('Enter');
  await s.pause(200);
  await s.key('Escape');
  await s.pause(500);
  for (const tool of ['h', 'v']) {
    await s.key(tool);
    await s.pause(600);
    const hint = s.role('button', 'Close this hint');
    if (await hint.isVisible()) await s.click(hint, 0);
  }
  await setField(s, 'Size', 1105);
  await setField(s, /^Set X position/, 75);
  await setField(s, /^Set Y position/, 195);
  await s.hover({ x: 560, y: 640 }, 0);
  await s.tidy();
}

export const takes: Record<string, Take> = {
  behind: {
    scheme: 'dark',
    models: true,
    prepare: bigWord,
    play: async (s) => {
      await s.pause(500);
      const at = { x: 185, y: 290 };
      await s.hover(at, 900);
      await s.page.mouse.click(at.x, at.y, { button: 'right' });
      await s.pause(700);
      await s.mark('menu');
      const item = s.role('menuitem', /^Put Behind/);
      const box = (await item.boundingBox())!;
      await s.hover({ x: box.x - 14, y: box.y + box.height / 2 }, 400);
      await s.click(item, 400, { fx: 0.3 });
      await s.pause(500);
      await s.mark('press');
      await s.click(await s.photo(0.5, 0.55), 1000);
      await s.mark('pressed');
      await s.page.getByText('The layer now stands behind it').first().waitFor({ timeout: 90_000 });
      await s.mark('behind');
      await s.pause(1100);
      await s.hover({ x: 190, y: 310 }, 800);
      await s.pause(200);
      await s.mark('nudge');
      await s.drag([{ x: 190, y: 310 }, { x: 190, y: 274 }], 1000);
      await s.pause(300);
      await s.mark('nudged');
      await soon(s, s.role('button', /^Hand/), 800);
      await s.mark('done');
      await s.pause(2300);
    },
  },
};

export const stills: Record<string, Still> = {};

const CLOSE = { x: 55, y: 135, width: 1095 };

export const clips: Record<string, Clip> = {
  behind: { file: 'clip-behind.webp', width: 1280, fps: 15, segments: [
    { take: 'behind', from: 'start+0.3', to: 'menu-0.85' },
    { take: 'behind', from: 'menu-0.45', to: 'end', view: CLOSE },
  ] },
};
