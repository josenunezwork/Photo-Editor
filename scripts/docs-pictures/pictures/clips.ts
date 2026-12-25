// What only a movement explains.
import type { CanonicalScreenshotName } from '../../docs-screenshot-manifest';
import type { Stage } from '../../readme-film/stage';
import { TAKES } from '../../readme-film/takes';
import { ASIDE, menu } from '../../readme-film/takes/hand';
import { addAdjustment, openWith, settle, type Clip } from '../picture';

/** From side to side down the cushion, in shares of the photo, half a brush inside its edge. */
const CUSHION = [
  [0.261, 0.195], [0.377, 0.246], [0.539, 0.297], [0.725, 0.283], [0.874, 0.246],
  [0.829, 0.353], [0.696, 0.371], [0.464, 0.362], [0.348, 0.353], [0.262, 0.3],
  [0.255, 0.45], [0.464, 0.473], [0.696, 0.473], [0.783, 0.455],
  [0.755, 0.59], [0.58, 0.58], [0.348, 0.557], [0.238, 0.533],
  [0.191, 0.649], [0.348, 0.673], [0.58, 0.687], [0.745, 0.665],
  [0.748, 0.77], [0.638, 0.724], [0.406, 0.686], [0.139, 0.686],
] as const;

async function brushOf(s: Stage, size: number): Promise<void> {
  const now = async () => Number(await s.role('slider', 'Brush size').getAttribute('aria-valuenow'));
  for (let press = 0; press < 60 && (await now()) < size; press += 1) await s.key(']');
}

export const clips = {
  /** A black and white layer covers the photo; painting on its mask hides it where the cushion is. The sofa is gray anyway. */
  'layers-mask.webp': {
    prepare: async (s) => {
      await openWith(s, 'cat-cushion', 'b', 'Cushion');
      await addAdjustment(s, 'Black & White');
      await brushOf(s, 360);
      await s.hover({ x: 1120, y: 349 }, 0);
      await s.idle();
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(300);
      await s.hover(s.role('button', /^Add layer mask/), 700);
      await s.mark('mask');
      await s.pause(900);
      await s.click(s.role('button', /^Add layer mask/), 0);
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
    segments: [{ from: 'mask-0.2', to: 'away+2', view: { x: 240, y: 112, width: 1040 } }],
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
      { from: 'start+0.2', to: 'subject+0.3', view: { x: 0, y: 0, width: 1000 } },
      { from: 'found', to: 'done+2', view: { x: 52, y: 140, width: 936 } },
    ],
  },
  'adjustments-slider.webp': {
    // The whole photo changes with every picture of this clip, so it has fewer of them, and a photo with plain ground.
    fps: 10,
    prepare: async (s) => {
      await openWith(s, 'coral-shoe', 'v');
      await s.click(s.role('button', 'Add'), 0);
      await s.pause(500);
      await s.type('vibrance', 0);
      await s.pause(500);
      await s.key('Enter');
      await s.role('slider', 'Saturation').waitFor();
      await settle(s);
    },
    play: async (s) => {
      await s.pause(300);
      await s.slide(s.role('slider', 'Saturation'), [0.03, 0.8], 1200, 500);
      await s.mark('done');
      await s.pause(1500);
    },
    segments: [{ from: 'start', to: 'end', view: { x: 300, y: 187, width: 980 } }],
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
