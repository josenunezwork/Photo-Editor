// What only a movement explains.
import type { CanonicalScreenshotName } from '../../docs-screenshot-manifest';
import type { Stage } from '../../readme-film/stage';
import { TAKES } from '../../readme-film/takes';
import { ASIDE, menu } from '../../readme-film/takes/hand';
import { addAdjustment, openWith, settle, type Clip } from '../picture';

/** From side to side down the yellow cushion of `cat-cushion`, in shares of the photo. */
const CUSHION = [
  [0.232, 0.186], [0.377, 0.232], [0.539, 0.278], [0.725, 0.26], [0.888, 0.237],
  [0.87, 0.353], [0.696, 0.371], [0.464, 0.362], [0.249, 0.325],
  [0.244, 0.436], [0.464, 0.473], [0.696, 0.473], [0.83, 0.455],
  [0.795, 0.571], [0.58, 0.58], [0.348, 0.557], [0.191, 0.533],
  [0.157, 0.649], [0.348, 0.673], [0.58, 0.687], [0.772, 0.687],
  [0.789, 0.779], [0.638, 0.761], [0.406, 0.71], [0.116, 0.691],
] as const;

async function brushOf(s: Stage, size: number): Promise<void> {
  const now = async () => Number(await s.role('slider', 'Brush size').getAttribute('aria-valuenow'));
  for (let press = 0; press < 60 && (await now()) < size; press += 1) await s.key(']');
}

export const clips = {
  /** A black and white layer covers the photo; painting on its mask hides it where the cushion is. The sofa is gray anyway. */
  'layers-mask.webp': {
    prepare: async (s) => {
      await openWith(s, 'cat-cushion', 'b');
      await addAdjustment(s, 'Black & White');
      await brushOf(s, 360);
      await s.hover({ x: 860, y: 640 }, 0);
      await s.idle();
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(500);
      await s.mark('mask');
      await s.click(s.role('button', 'Add layer mask'), 700);
      await s.pause(300);
      await s.click(s.role('menuitem', /^Reveal All/), 500);
      await s.pause(500);
      await s.mark('masked');
      const path = await Promise.all(CUSHION.map(([x, y]) => s.photo(x, y)));
      await s.hover(path[0]!, 800);
      await s.pause(250);
      await s.mark('paint');
      await s.drag(path, 4200);
      await s.pause(200);
      await s.mark('painted');
      await s.hover({ x: 860, y: 640 }, 600);
      await s.mark('away');
      await s.pause(2200);
    },
    segments: [{ from: 'start', to: 'away+2', view: { x: 240, y: 90, width: 1040 } }],
  },
  'selections-cut-out.webp': {
    models: true,
    prepare: async (s) => {
      await s.openPhoto('coral-shoe');
      await s.idle();
      await s.hover({ x: 420, y: 98 }, 0);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(400);
      await menu(s, 'Select', /^Subject/);
      await s.mark('subject');
      await s.role('button', /Mask from Selection/).waitFor();
      await s.pause(300);
      await s.mark('found');
      await s.pause(1200);
      await s.click(s.role('button', /Cut Out/), 900);
      await s.mark('cut');
      await s.idle();
      await s.hover(ASIDE, 700);
      await s.mark('done');
      await s.pause(2200);
    },
    segments: [
      { from: 'start', to: 'subject+0.4' },
      { from: 'found', to: 'done+2' },
    ],
  },
  'adjustments-slider.webp': {
    // The whole photo changes with every picture of this clip, so it has fewer of them, and a photo with plain ground.
    fps: 10,
    prepare: async (s) => {
      await openWith(s, 'coral-shoe', 'v');
      await s.click(s.role('button', 'Add'), 0);
      await s.pause(500);
      await s.type('hue', 0);
      await s.pause(500);
      await s.key('Enter');
      await s.role('slider', 'Hue').waitFor();
      await settle(s);
    },
    play: async (s) => {
      await s.pause(300);
      await s.slide(s.role('slider', 'Hue'), [0.78, 0.12], 1300, 500);
      await s.mark('done');
      await s.pause(1500);
    },
    segments: [{ from: 'start', to: 'end', view: { x: 440, y: 275, width: 840 } }],
  },
  /** On this device: one click marks the shoe, one sentence gives it a new color. */
  'ask-recolor.webp': {
    ...TAKES.recolour!,
    models: true,
    segments: [
      { from: 'start', to: 'marked+1' },
      { from: 'type+0.15', to: 'send+0.5', view: { x: 380, y: 234, width: 860 } },
      { from: 'draft+0.05', to: 'draft+1.2' },
      { from: 'compare', to: 'compared', view: { x: 56, y: 192, width: 800 } },
      { from: 'compared+0.2', to: 'keep+0.6' },
      { from: 'last', to: 'last+2.2' },
    ],
  },
} as const satisfies Partial<Record<CanonicalScreenshotName, Clip>>;
