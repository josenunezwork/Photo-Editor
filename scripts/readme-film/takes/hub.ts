// The project screens, and one photo's edit given to every other photo of its project.
import type { Stage } from '../stage';
import { menu, openTile } from './hand';
import type { Clip, Still, Take } from './types';

/** Made in this order, so the last one stands first on the Projects screen. */
const HUB_PROJECTS: readonly Parameters<Stage['photoProject']>[0][] = [
  { name: 'Shoe launch', colorLabel: 'blue', photos: ['sneaker', 'knit-sneaker', 'box-sneakers'] },
  { name: 'Desk lamps', colorLabel: 'yellow', photos: ['desk-lamp3', 'desk-lamp', 'desk-lamp2'] },
  { name: 'Old prints', colorLabel: 'gray', photos: ['seaside-1960s'] },
  { name: 'Gift guide', colorLabel: 'red', photos: ['candle-amber', 'cream-headphones', 'blue-candle', 'navy-backpack'] },
  { name: 'City at night', colorLabel: 'purple', photos: ['city-rain'] },
  { name: 'Living room', colorLabel: 'green', photos: ['green-sofa', 'cat-cushion', 'linen-lamp'] },
  { name: 'Portraits', colorLabel: 'orange', photos: ['portrait-curls'] },
  { name: 'Cafe menu', colorLabel: 'yellow', photos: ['brunch', 'green-mug', 'clay-mug'] },
  { name: 'Weekend in the mountains', colorLabel: 'blue', photos: ['alpine-lake'] },
  { name: 'Spring collection', colorLabel: 'green', photos: ['coral-shoe', 'cat-mug', 'cat-lamp', 'cat-bowl', 'cat-vase', 'cat-basket'] },
];

const TRIP = [
  ['alpine-lake', 'Alpine lake'], ['beach-dog', 'Beach run'], ['brunch', 'Pancakes'], ['green-sofa', 'Our cottage'],
  ['seaside-1960s', 'Promenade'], ['city-rain', 'Rainy night'], ['portrait-curls', 'Portrait'], ['mug-spoon', 'Morning coffee'],
] as const;

const SPRING = [
  ['coral-shoe', 'Coral runner'], ['cat-mug', 'Speckled mug'], ['cat-cushion', 'Linen cushion'], ['cat-lamp', 'Table lamp'], ['navy-backpack', 'Day backpack'],
  ['cat-bowl', 'Clay bowl'], ['candle-amber', 'Amber candle'], ['cat-basket', 'Woven basket'], ['cream-headphones', 'Headphones'], ['blue-candle', 'Blue candle'],
] as const;

/** Puts the suggested look away: these photos have no result to show for it. */
async function quietProject(s: Stage): Promise<void> {
  await s.idle();
  await s.click(s.role('button', 'Not Now'), 0);
  await s.pause(700);
  await s.idle();
}

export const takes: Record<string, Take> = {
  /** A look and one slider on one photo, then Edit > Give This Edit to… for the rest of the project. */
  oneEdit: {
    scheme: 'dark',
    models: false,
    prepare: async (s) => {
      await s.photoProject({ name: 'Summer trip', colorLabel: 'blue', photos: TRIP });
      await quietProject(s);
      await openTile(s, 'Alpine lake');
      await s.goto('editor', { ask: 'closed', workspace: 'pro' });
      await s.idle();
      await s.click(s.role('button', 'Add'), 0);
      await s.pause(500);
      await s.type('exposure', 20);
      await s.pause(500);
      await s.key('Enter');
      const exposure = s.role('slider', 'Exposure');
      await exposure.waitFor();
      await s.pause(600);
      await s.slide(exposure, [0.52], 200, 100);
      // Room for the slider and the looks together, so the panel does not scroll on camera.
      await s.click(s.role('button', /^Collapse Layers panel/), 0);
      await s.pause(600);
      await s.hover(await s.photo(0.7, 0.45), 0);
      await s.pause(1000);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(300);
      await s.click(s.role('button', /^Apply B&W Film/), 700);
      await s.mark('look');
      await s.pause(900);
      await s.key('Meta+s');
      await s.pause(900);
      await s.mark('menu');
      await menu(s, 'Edit', /^Give This Edit to/);
      const give = s.role('button', /^Give to \d/);
      await give.waitFor();
      await s.pause(700);
      await s.mark('dialog');
      await s.pause(800);
      await s.click(give, 900);
      await s.mark('give');
      for (let step = 1; step <= 6; step += 1) {
        await s.pause(700);
        await s.mark(`giving-${step.toString()}`);
      }
      await s.page.getByText(/^Gave the edit to/).first().waitFor({ timeout: 120_000 });
      await s.mark('given');
      await s.pause(2500);
    },
  },
};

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
      await s.tidy();
    },
  },
};

/** The Edit menu around Give This Edit to…. */
const MENU = { x: 0, y: 210, width: 800 } as const;
/** The photos of the dialog and its button row. */
const DIALOG = { x: 240, y: 246, width: 800 } as const;

export const clips: Record<string, Clip> = {
  oneEdit: {
    file: 'clip-one-edit.webp', width: 1280, fps: 15,
    segments: [
      { take: 'oneEdit', from: 'start+0.4', to: 'look+0.7' },
      { take: 'oneEdit', from: 'menu+0.4', to: 'menu+2.2' },
      { take: 'oneEdit', from: 'menu+2.3', to: 'dialog-0.9', view: MENU },
      { take: 'oneEdit', from: 'dialog+0.5', to: 'give+0.1', view: DIALOG },
      { take: 'oneEdit', from: 'give+0.65', to: 'given-0.4', seconds: 2.2, view: DIALOG },
      { take: 'oneEdit', from: 'given+0.3', to: 'end' },
    ],
  },
};
