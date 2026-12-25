// What only a movement explains.
import type { CanonicalScreenshotName } from '../../docs-screenshot-manifest';
import type { Stage } from '../../readme-film/stage';
import { TAKES } from '../../readme-film/takes';
import { ASIDE, menu } from '../../readme-film/takes/hand';
import { addAdjustment, openWith, settle, type Clip } from '../picture';

/** The red dress of `seaside-1960s`, in shares of the photo: round its edge first, then its inside. */
const DRESS = [
  [0.5801, 0.3744], [0.5881, 0.3937], [0.5737, 0.4081], [0.5593, 0.4321], [0.5593, 0.497], [0.5593, 0.5691], [0.5609, 0.6268], [0.5753, 0.6485], [0.5929, 0.6677], [0.5969, 0.6941], [0.5913, 0.7098],
  [0.5561, 0.711], [0.508, 0.7085], [0.5024, 0.6773], [0.504, 0.6292], [0.5056, 0.5691], [0.5112, 0.5331], [0.5208, 0.497], [0.5192, 0.4321], [0.5016, 0.3937], [0.5072, 0.3768], [0.5208, 0.4129],
  [0.5425, 0.4201], [0.5561, 0.4177], [0.5417, 0.4489], [0.5417, 0.497], [0.5337, 0.5451], [0.5337, 0.6052], [0.5401, 0.6485], [0.5673, 0.6773], [0.5337, 0.6845],
] as const;

async function brushOf(s: Stage, size: number): Promise<void> {
  const now = async () => Number(await s.role('slider', 'Brush size').getAttribute('aria-valuenow'));
  for (let press = 0; press < 60 && (await now()) < size; press += 1) await s.key(']');
}

export const clips = {
  /** A black and white layer covers the photo; painting on its mask hides it where the dress is. */
  'layers-mask.webp': {
    prepare: async (s) => {
      await openWith(s, 'seaside-1960s', 'b');
      await addAdjustment(s, 'Black & White');
      await s.click(s.role('button', 'Zoom presets'), 0);
      await s.click(s.role('menuitem', /^50/), 0);
      await brushOf(s, 90);
      await s.hover({ x: 800, y: 300 }, 0);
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
      const path = await Promise.all(DRESS.map(([x, y]) => s.photo(x, y)));
      await s.hover(path[0]!, 800);
      await s.pause(250);
      await s.mark('paint');
      await s.drag(path, 3600);
      await s.pause(200);
      await s.mark('painted');
      await s.hover({ x: 800, y: 300 }, 600);
      await s.mark('away');
      await s.pause(2000);
    },
    segments: [
      { from: 'start', to: 'away+1.8', view: { x: 320, y: 40, width: 960 } },
    ],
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
      await s.click(s.role('button', 'Cut Out'), 900);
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
