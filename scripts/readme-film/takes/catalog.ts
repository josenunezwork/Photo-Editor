// One look for a whole catalogue: tried on samples, adjusted, used on every photo, and the odd ones reviewed first.
import type { Stage } from '../stage';
import { PRODUCTS, suggestedLookButton, suggestedLookReady } from './hand';
import type { Clip, Still, Take } from './types';

const background = (s: Stage, name: string) => s.role('radio', name).or(s.role('button', name)).first();

const catalogue: Take = {
  scheme: 'dark',
  models: true,
  off: 'the suggested look holds back most of the demo photos',
  prepare: async (s) => {
    await s.photoProject({ name: 'Spring collection', photos: PRODUCTS });
    await suggestedLookReady(s);
    // The settings stay open once used, so the clip can start with them in view.
    await s.click(s.role('button', 'Adjust'), 0);
    await s.idle();
    await s.hover({ x: 1000, y: 560 }, 0);
    await s.tidy();
  },
  play: async (s) => {
    await s.pause(700);
    await s.mark('suggested');
    await s.click(background(s, 'Light gray'), 800);
    await suggestedLookReady(s);
    await s.mark('adjusted');
    await s.pause(2200);
    await s.click(background(s, 'White'), 500);
    await suggestedLookReady(s);
    await s.mark('white');
    await s.pause(1000);
    await s.hover(suggestedLookButton(s), 800);
    await s.mark('run');
    await s.click(suggestedLookButton(s), 100);
    await s.hover({ x: 720, y: 640 }, 900);
    await s.mark('running');
    await s.role('button', /^Keep \d/).waitFor({ timeout: 120_000 });
    await s.idle();
    await s.mark('ready');
    await s.pause(1500);
    await s.click(s.role('button', 'Project status details'), 900);
    await s.pause(700);
    await s.mark('details');
    await s.click(s.role('button', 'Full Review…'), 800);
    await s.anchor('review-storefront-toggle').waitFor();
    await s.pause(900);
    await s.mark('review');
    await s.click(s.anchor('review-storefront-toggle'), 900);
    await s.pause(1200);
    await s.mark('storefront');
    await s.click(s.anchor('review-sort-most-different'), 900);
    await s.pause(900);
    await s.mark('sorted');
    await s.pause(1200);
    await s.click(s.role('button', /^Set Aside the \d That Differ/), 800);
    await s.pause(700);
    await s.mark('aside');
    await s.pause(1300);
    await s.click(s.role('button', /^Keep All Ready/), 900);
    await s.pause(1200);
    await s.mark('kept');
    await s.pause(2000);
  },
};

export const takes: Record<string, Take> = {
  catalog: catalogue,
};

export const stills: Record<string, Still> = {};

// The page close to the before and after pairs and their settings, and the review dialog without the page behind it.
const PAIRS = { x: 180, y: 225, width: 780 };
const REVIEW = { x: 80, y: 0, width: 1120 };

export const clips: Record<string, Clip> = {
  look: {
    file: 'clip-catalogue-look.webp', width: 1280, fps: 15,
    segments: [
      { take: 'catalog', from: 'start', to: 'suggested' },
      { take: 'catalog', from: 'suggested+0.1', to: 'adjusted+2', view: PAIRS },
      { take: 'catalog', from: 'adjusted+2.1', to: 'run-0.5', view: PAIRS },
    ],
  },
  review: {
    file: 'clip-review-differ.webp', width: 1280, fps: 15,
    segments: [
      { take: 'catalog', from: 'run-0.6', to: 'running' },
      { take: 'catalog', from: 'ready', to: 'ready+1' },
      { take: 'catalog', from: 'storefront-1.6', to: 'storefront', view: REVIEW },
      { take: 'catalog', from: 'storefront+0.6', to: 'sorted', view: REVIEW },
      { take: 'catalog', from: 'sorted+0.9', to: 'aside+0.9', view: REVIEW },
      { take: 'catalog', from: 'kept-1.7', to: 'end', view: REVIEW },
    ],
  },
};
