// An old print is healed: scratches, a corner crease and dust, then its colours.
import type { Stage } from '../stage';
import { ASIDE, menu } from './hand';
import type { Clip, Still, Take } from './types';

type Spot = readonly [number, number];

// Where the damage lies on the demo print `old-print`, in parts of its width and height. We scratched it ourselves.
const SCRATCHES = {
  sky: [[0.086, 0.043], [0.111, 0.083], [0.134, 0.121], [0.157, 0.159], [0.179, 0.203], [0.201, 0.244], [0.222, 0.285], [0.241, 0.328], [0.262, 0.374]],
  sky2: [[0.655, 0.054], [0.68, 0.087], [0.706, 0.122], [0.733, 0.152], [0.764, 0.178], [0.794, 0.201], [0.823, 0.225], [0.853, 0.248], [0.884, 0.266]],
  sea: [[0.198, 0.428], [0.225, 0.429], [0.252, 0.432], [0.277, 0.438], [0.302, 0.447], [0.326, 0.452], [0.352, 0.456], [0.378, 0.461], [0.404, 0.462]],
  sky3: [[0.345, 0.1], [0.36, 0.121], [0.377, 0.141], [0.392, 0.164], [0.404, 0.19], [0.416, 0.217], [0.426, 0.245], [0.432, 0.276], [0.435, 0.309]],
  walk: [[0.699, 0.734], [0.729, 0.743], [0.76, 0.758], [0.791, 0.777], [0.821, 0.796], [0.851, 0.815], [0.88, 0.835], [0.909, 0.851], [0.941, 0.86]],
  walk2: [[0.046, 0.9], [0.074, 0.889], [0.102, 0.884], [0.129, 0.885], [0.158, 0.89], [0.187, 0.902], [0.214, 0.913], [0.241, 0.93], [0.267, 0.958]],
  crease: [[0.868, 0.004], [0.9, 0.045], [0.935, 0.095], [0.97, 0.147], [0.997, 0.188]],
} as const satisfies Record<string, readonly Spot[]>;
/** What the strokes leave behind, clicked away like the dust. */
const CRUMBS: readonly Spot[] = [[0.894, 0.85], [0.341, 0.461], [0.114, 0.072]];
const DUST: readonly Spot[] = [[0.911, 0.055], [0.841, 0.213], [0.799, 0.158], [0.674, 0.076], [0.651, 0.219], [0.413, 0.265], [0.378, 0.205], [0.286, 0.215], [0.148, 0.175], [0.13, 0.253], [0.057, 0.302], [0.085, 0.105], [0.202, 0.456], [0.308, 0.478], [0.157, 0.84], [0.087, 0.862], [0.081, 0.938], [0.391, 0.048], [0.905, 0.344], [0.863, 0.671], [0.805, 0.729], [0.784, 0.798], [0.834, 0.918], [0.889, 0.789]];

const STEPS = 24;
const brushSize = (s: Stage) => s.role('slider', /size/i);

/** One steady stroke along a scratch. */
async function stroke(s: Stage, name: keyof typeof SCRATCHES, ms: number): Promise<void> {
  const points = await Promise.all(SCRATCHES[name].map(([x, y]) => s.photo(x, y)));
  await s.hover(points[0]!, 450);
  await s.pause(120);
  await s.page.mouse.down();
  // The same few steps every time, so the same places heal in a rehearsal and on film; paced by the clock, because a
  // move takes longer while the app heals and the camera runs.
  const start = Date.now();
  for (let step = 1; step <= STEPS; step += 1) {
    const at = (step / STEPS) * (points.length - 1);
    const leg = Math.min(Math.floor(at), points.length - 2);
    const [from, to] = [points[leg]!, points[leg + 1]!];
    await s.pointer.to(from.x + (to.x - from.x) * (at - leg), from.y + (to.y - from.y) * (at - leg), 0);
    await s.pause(Math.max(0, start + (ms * step) / STEPS - Date.now()));
  }
  await s.page.mouse.up();
}

export const takes: Record<string, Take> = {
  heal: {
    scheme: 'dark',
    models: false,
    prepare: async (s) => {
      await s.openPhoto('old-print');
      await s.key('j');
      await s.click(s.role('button', 'Close this hint'), 0);
      // At 48 px a stroke leaves crumbs of the scratch behind; from 64 px it heals whole.
      for (let press = 0; press < 40 && Number(await brushSize(s).getAttribute('aria-valuenow')) < 64; press += 1) await s.key(']');
      await s.idle();
      await s.hover(await s.photo(...SCRATCHES.sky[0]), 0);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(200);
      await stroke(s, 'sky', 1000);
      await s.pause(500);
      await s.mark('sky');
      await stroke(s, 'sky2', 1000);
      await s.pause(500);
      await s.mark('sky2');
      // The fold is wider than one stroke heals at the photo's edge.
      await stroke(s, 'crease', 800);
      await stroke(s, 'crease', 800);
      await s.pause(700);
      await s.mark('crease');
      for (const name of ['sky3', 'sea', 'walk2', 'walk'] as const) {
        await stroke(s, name, 800);
        await s.pause(300);
      }
      await s.mark('scratches');
      for (const [x, y] of [...CRUMBS, ...DUST]) await s.click(await s.photo(x, y), 260);
      await s.idle();
      await s.mark('dust');
      await menu(s, 'Image', /^Auto Color/);
      await s.mark('auto');
      await s.hover(ASIDE, 600);
      await s.pause(1200);
      await s.mark('restored');
      await s.page.keyboard.down('Backslash');
      await s.pause(1400);
      await s.mark('before');
      await s.page.keyboard.up('Backslash');
      await s.pause(2300);
    },
  },
};

export const stills: Record<string, Still> = {};

const PHOTO = { x: 84, y: 160, width: 872 };

export const clips: Record<string, Clip> = {
  heal: {
    file: 'clip-heal.webp',
    width: 1280,
    fps: 15,
    segments: [
      { take: 'heal', from: 'start+0.2', to: 'sky' },
      { take: 'heal', from: 'sky+0.1', to: 'sky2', seconds: 1.4, view: PHOTO },
      { take: 'heal', from: 'sky2+0.1', to: 'crease', seconds: 1.2, view: PHOTO },
      { take: 'heal', from: 'crease+0.1', to: 'dust', seconds: 1.7, view: PHOTO },
      { take: 'heal', from: 'dust+0.7', to: 'auto+0.5' },
      { take: 'heal', from: 'auto+0.6', to: 'end', view: PHOTO },
    ],
  },
};
