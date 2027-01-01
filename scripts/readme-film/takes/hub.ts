import type { Stage } from '../stage';
import { SPRING } from './hand';
import type { Clip, Still, Take } from './types';

/** Made in this order, so the last one stands first on the Projects screen. */
const HUB_PROJECTS: readonly Parameters<Stage['photoProject']>[0][] = [
  { name: 'Shoe launch', colorLabel: 'blue', photos: ['sneaker', 'knit-sneaker', 'box-sneakers'] },
  { name: 'Desk lamps', colorLabel: 'yellow', photos: ['desk-lamp3', 'desk-lamp', 'desk-lamp2'] },
  { name: 'Old prints', colorLabel: 'gray', photos: ['seaside-1960s'] },
  { name: 'Gift guide', colorLabel: 'red', photos: ['candle-amber', 'sample-product-lamp', 'blue-candle', 'navy-backpack'] },
  { name: 'City at night', colorLabel: 'purple', photos: ['city-rain'] },
  { name: 'Living room', colorLabel: 'green', photos: ['green-sofa', 'cat-cushion', 'linen-lamp'] },
  { name: 'Portraits', colorLabel: 'orange', photos: ['portrait-curls'] },
  { name: 'Cafe menu', colorLabel: 'yellow', photos: ['brunch', 'green-mug', 'clay-mug'] },
  { name: 'Weekend in the mountains', colorLabel: 'blue', photos: ['alpine-lake'] },
  { name: 'Spring collection', colorLabel: 'green', photos: SPRING },
];

async function quietProject(s: Stage): Promise<void> {
  await s.idle();
  await s.click(s.role('button', 'Not Now'), 0);
  await s.pause(700);
  await s.idle();
}

export const takes: Record<string, Take> = {};

export const stills: Record<string, Still> = {
  hub: {
    file: 'readme-project-hub.jpg',
    models: false,
    prepare: async (s) => {
      for (const project of HUB_PROJECTS) {
        await s.photoProject(project);
        await s.idle();
      }
      await s.goto('projects');
      await s.idle();
      await s.pause(1500);
      await s.tidy();
    },
  },
  project: {
    file: 'readme-project-photos.jpg',
    models: false,
    prepare: async (s) => {
      await s.photoProject({ name: 'Spring collection', colorLabel: 'green', photos: SPRING });
      await quietProject(s);
      await s.click(s.role('button', 'View'), 0);
      await s.click(s.role('button', 'Large'), 0);
      await s.key('Escape');
      await s.idle();
      await s.pause(800);
      await s.tidy();
    },
  },
};

export const clips: Record<string, Clip> = {};
