import type { Locator } from '@playwright/test';

import type { Stage } from '../stage';
import type { Clip, Still, Take } from './types';

async function soon(s: Stage, target: Locator, ms = 0, at?: { fx?: number; fy?: number }): Promise<void> {
  await target.waitFor({ timeout: 5000 });
  await s.click(target, ms, at);
}

/**
 * Off camera: one word in the Poster style, drawn large by its corner. The app takes the notch between tongue and heel for
 * shoe, so the word has its open space there, between T and A. Points are in page pixels and fit this photo and word.
 */
async function bigWord(s: Stage): Promise<void> {
  await s.openPhoto('coral-shoe');
  await s.idle();
  await s.key('t');
  await s.pause(400);
  await s.click({ x: 194, y: 234 }, 0);
  await s.pause(500);
  await s.type('VITAL', 20);
  await s.key('Meta+Enter');
  await s.pause(600);
  await soon(s, s.role('button', /^Text style/));
  await soon(s, s.role('button', /^Apply Poster/));
  await s.pause(700);
  await s.click(s.role('spinbutton', 'Text font size'), 0);
  await s.key('Meta+a');
  await s.type('400', 10);
  await s.key('Enter');
  await s.pause(500);
  await soon(s, s.role('button', /^Text color/));
  await soon(s, s.role('textbox', 'Hex'));
  await s.key('Meta+a');
  await s.type('ffffff', 10);
  await s.key('Enter');
  await s.pause(200);
  await s.key('Escape');
  await s.pause(500);
  // The frame's corner.
  await s.drag([{ x: 373, y: 370 }, { x: 867, y: 606 }], 400);
  await s.pause(600);
  // The tips of the tools used on camera are closed here.
  for (const tool of ['h', 'v']) {
    await s.key(tool);
    await s.pause(600);
    const hint = s.role('button', 'Close this hint');
    if (await hint.isVisible()) await s.click(hint, 0);
  }
  await s.drag([{ x: 330, y: 450 }, { x: 377, y: 369 }], 400);
  await s.pause(400);
  await s.hover({ x: 560, y: 640 }, 0);
  await s.tidy();
}

export const takes: Record<string, Take> = {
  /** A headline over the whole photo goes behind the shoe, and stays there when it is moved. */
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
      await soon(s, s.role('menuitem', /^Put Behind/), 700, { fx: 0.3 });
      await s.pause(500);
      await s.mark('press');
      await s.click(await s.photo(0.5, 0.55), 1000);
      await s.mark('pressed');
      await s.page.getByText('The layer now stands behind it').first().waitFor({ timeout: 25_000 });
      await s.mark('behind');
      await s.pause(1100);
      await s.hover({ x: 190, y: 310 }, 800);
      await s.pause(200);
      await s.mark('nudge');
      await s.drag([{ x: 190, y: 310 }, { x: 190, y: 274 }], 1000);
      await s.pause(300);
      await s.mark('nudged');
      // Another tool, so the frame round the word goes and the finished picture stands alone.
      await soon(s, s.role('button', /^Hand/), 800);
      await s.mark('done');
      await s.pause(2300);
    },
  },
};

export const stills: Record<string, Still> = {};

/** The photo and the notes above it, without the panels. */
const CLOSE = { x: 60, y: 112, width: 920 };

export const clips: Record<string, Clip> = {
  behind: { file: 'clip-behind.webp', width: 1280, fps: 15, segments: [
    { take: 'behind', from: 'start+0.3', to: 'menu-0.75' },
    { take: 'behind', from: 'menu-0.6', to: 'pressed+0.4', view: CLOSE },
    // Finding the shoe takes a second or two.
    { take: 'behind', from: 'behind-0.4', to: 'end', view: CLOSE },
  ] },
};
