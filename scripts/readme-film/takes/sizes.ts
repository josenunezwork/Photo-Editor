// One design made again as a square, a story and a banner. Two parts on a plain color: a headline baked into or laid
// beside something in a flat photo ends up on top of it once the photo is cropped.
import type { Locator } from '@playwright/test';

import type { Stage } from '../stage';
import { menu } from './hand';
import type { Clip, Still, Take } from './types';

const FONT = 'Serif';
const COLOR = '14213d';
const GROUND = 'ffcb57';

/** Off camera: fails soon when the control is not there. */
async function pick(s: Stage, target: Locator): Promise<void> {
  await target.waitFor({ timeout: 5000 });
  await s.click(target, 0);
}

/** Waits for the photo of the tab in front: until it is open, the panels are covered. */
async function opened(s: Stage): Promise<void> {
  await s.idle();
  await s.page.locator('[data-photo-wait]').first().waitFor({ state: 'hidden', timeout: 30_000 });
  await s.pause(200);
}

/** Sets a line of text in the photo; the top left corner is a fraction of it. */
async function line(s: Stage, text: string, size: number, fx: number, fy: number): Promise<void> {
  await s.key('t');
  await s.pause(300);
  await s.click(await s.photo(fx, fy), 0);
  await s.pause(600);
  await s.type(text, 10);
  await s.key('Meta+Enter');
  await s.pause(700);
  await pick(s, s.role('spinbutton', 'Text font size'));
  await s.key('Meta+a');
  await s.type(size.toString(), 10);
  await s.key('Enter');
  await s.pause(500);
}

/** Puts what the photo shows on one color: a cut-out layer over a plain one. */
async function cutOutOnColor(s: Stage, hex: string): Promise<void> {
  await menu(s, 'Select', /^Subject/);
  await s.role('button', /Mask from Selection/).waitFor({ timeout: 25_000 });
  for (const [kind, radius] of [['Smooth', '5'], ['Shrink', '2']] as const) {
    await menu(s, 'Select', /^Refine Edge/);
    await pick(s, s.page.getByText(kind, { exact: true }).locator('visible=true').first());
    await pick(s, s.page.getByLabel('Radius (px)').locator('visible=true').first());
    await s.key('Meta+a');
    await s.type(radius, 10);
    await s.pause(500);
    await pick(s, s.role('button', 'Apply to Selection'));
    await s.idle();
  }
  await menu(s, 'Select', /^Replace Background/);
  await s.role('button', 'Mend Cut-Out').waitFor({ timeout: 25_000 });
  await pick(s, s.role('radio', /^Custom color/));
  await pick(s, s.role('button', /^Backdrop color/));
  await pick(s, s.role('textbox', 'Hex'));
  await s.key('Meta+a');
  await s.type(hex, 10);
  await s.key('Enter');
  await s.pause(400);
  await pick(s, s.role('button', 'Keep'));
  await s.role('button', 'Keep').waitFor({ state: 'hidden', timeout: 10_000 });
  await s.key('Meta+d');
  await s.idle();
}

/** Font and color for the lines that follow. */
async function typeStyle(s: Stage): Promise<void> {
  await s.key('t');
  await s.pause(400);
  await s.click(s.page.locator('[data-font-browser-trigger]').locator('visible=true').first(), 0);
  await s.pause(700);
  await pick(s, s.role('option', new RegExp(`^Use ${FONT}`)));
  await s.pause(500);
  await pick(s, s.role('button', /^Text color/));
  await s.pause(500);
  await pick(s, s.role('textbox', 'Hex'));
  await s.key('Meta+a');
  await s.type(COLOR, 10);
  await s.key('Enter');
  await s.key('Escape');
  await s.pause(500);
}

export const takes: Record<string, Take> = {
  sizes: {
    scheme: 'dark',
    models: true,
    prepare: async (s) => {
      await s.openPhoto('navy-backpack');
      await s.idle();
      await cutOutOnColor(s, GROUND);
      await s.key('v');
      await s.pause(400);
      await s.drag([await s.photo(0.5, 0.5), await s.photo(0.6, 0.5), await s.photo(0.72, 0.5)], 500);
      await s.idle();
      // Off the mask, which would take the text color as a gray.
      await pick(s, s.role('button', /^Backdrop 1/));
      await typeStyle(s);
      await line(s, 'Pack\nlight', 240, 0.06, 0.21);
      await s.key('h');
      await pick(s, s.role('button', 'Close this hint')).catch(() => undefined);
      await s.idle();
      await s.hover(await s.photo(0.3, 0.9), 0);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(500);
      await s.mark('design');
      await menu(s, 'Image', /^Same in Another Size/);
      await s.page.locator('[data-size-preview="Your Size"]').waitFor({ timeout: 10_000 });
      await s.pause(300);
      await s.mark('dialog');
      await s.pause(900);
      for (const size of ['Square', 'Story', 'Banner']) {
        await s.click(s.role('button', new RegExp(`^${size},`)), 550);
        await s.pause(200);
      }
      await s.mark('chosen');
      await s.click(s.role('button', 'Make 3 Sizes'), 650);
      await s.mark('make');
      await s.role('tab', /Banner/).waitFor({ timeout: 30_000 });
      await opened(s);
      await s.mark('banner');
      await s.pause(1100);
      for (const size of ['Square', 'Story']) {
        await s.click(s.role('tab', new RegExp(size)), 700);
        await opened(s);
        await s.mark(size.toLowerCase());
        await s.pause(1000);
      }
      await s.hover({ x: 860, y: 560 }, 700);
      await s.mark('last');
      await s.pause(2200);
    },
  },
};

export const stills: Record<string, Still> = {};

export const clips: Record<string, Clip> = {
  sizes: { file: 'clip-sizes.webp', width: 1280, fps: 15, segments: [
    { take: 'sizes', from: 'start+0.2', to: 'dialog+0.4' },
    { take: 'sizes', from: 'dialog+0.8', to: 'make+0.1' },
    { take: 'sizes', from: 'banner', to: 'banner+1.1' },
    { take: 'sizes', from: 'square', to: 'square+1.1' },
    { take: 'sizes', from: 'last-0.7', to: 'last+2' },
  ] },
};
