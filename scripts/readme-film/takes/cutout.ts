import type { Stage } from '../stage';
import { ASIDE, menu, noHints } from './hand';
import type { Clip, Still, Take } from './types';

type Points = readonly (readonly [number, number])[];

async function stroke(s: Stage, points: Points, ms: number): Promise<void> {
  const path: { x: number; y: number }[] = [];
  for (const [fx, fy] of points) path.push(await s.photo(fx, fy));
  await s.hover(path[0]!, 450);
  await s.drag(path, ms);
}

async function strandsReady(s: Stage): Promise<void> {
  await s.pause(150);
  await s.page.getByText('Updating preview').waitFor({ state: 'hidden' });
  await s.pause(250);
}

async function smallerBrush(s: Stage, steps: number): Promise<void> {
  for (let step = 0; step < steps; step += 1) await s.key('[');
}

export const takes: Record<string, Take> = {
  cutout: {
    scheme: 'dark',
    models: true,
    prepare: async (s) => {
      await s.openPhoto('portrait-curls');
      await s.idle();
      await noHints(s);
      await s.hover({ x: 420, y: 98 }, 0);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(250);
      await menu(s, 'Select', /^Subject/);
      await s.mark('subject');
      await s.role('button', /Mask from Selection/).waitFor();
      await s.pause(700);
      await s.mark('found');
      await menu(s, 'Select', /^Refine Edge/);
      await s.click(s.role('button', 'Hair Brush'), 600);
      await smallerBrush(s, 6);
      await s.pause(200);
      await s.mark('brush');
      await stroke(s, [[0.408, 0.585], [0.411, 0.5], [0.422, 0.395], [0.455, 0.265], [0.519, 0.15], [0.616, 0.095]], 1200);
      await strandsReady(s);
      await s.mark('left');
      await stroke(s, [[0.616, 0.095], [0.706, 0.13], [0.771, 0.21], [0.798, 0.32], [0.828, 0.465], [0.852, 0.55]], 1200);
      await strandsReady(s);
      await s.mark('right');
      await s.click(s.role('button', /^Apply( to Selection)?$/), 600);
      await s.pause(300);
      await s.mark('applied');
      await menu(s, 'Select', /^Replace Background/);
      await s.role('button', 'Mend Cut-Out').waitFor();
      await s.pause(300);
      await s.mark('white');
      await s.click(s.role('button', 'Mend Cut-Out'), 500);
      await s.pause(400);
      await s.mark('mend');
      await stroke(s, [[0.862, 0.79], [0.88, 0.89], [0.886, 0.985], [0.85, 0.985], [0.848, 0.88]], 1000);
      await s.pause(250);
      await s.mark('sleeve');
      await s.click(s.role('radio', 'Take Away'), 500);
      await smallerBrush(s, 6);
      await stroke(s, [[0.392, 0.645], [0.408, 0.622]], 350);
      await stroke(s, [[0.822, 0.4], [0.822, 0.47]], 350);
      await stroke(s, [[0.856, 0.49], [0.863, 0.55]], 350);
      await stroke(s, [[0.846, 0.66], [0.828, 0.655]], 350);
      await s.pause(250);
      await s.mark('mended');
      await s.click(s.role('button', 'Choose Backdrop'), 500);
      await s.click(s.role('radio', /^Custom color/), 500);
      await s.click(s.role('button', /^Backdrop color/), 450);
      await s.pause(300);
      await s.mark('picker');
      const picker = s.page.getByLabel('Backdrop color picker').getByRole('slider');
      const [square, hue] = [picker.nth(0), picker.nth(1)];
      await s.drag([await s.point(square, { fx: 0.05, fy: 0.05 }), await s.point(square, { fx: 0.3, fy: 0.35 }), await s.point(square, { fx: 0.5, fy: 0.64 })], 1100);
      await s.pause(200);
      await s.mark('blue');
      await s.drag([await s.point(hue, { fx: 0.6 }), await s.point(hue, { fx: 0.51 })], 600);
      await s.pause(350);
      await s.mark('teal');
      await s.click(s.role('button', 'Keep'), 500);
      await s.role('button', 'Keep').waitFor({ state: 'hidden' });
      await s.key('Meta+d');
      await s.key('h');
      await s.hover(ASIDE, 600);
      await s.mark('kept');
      await s.pause(4000);
    },
  },
};

export const stills: Record<string, Still> = {};

const HAIR = { x: 433, y: 195, width: 652 } as const;

export const clips: Record<string, Clip> = {
  cutout: {
    file: 'clip-cutout.webp', width: 1280, fps: 15, quality: 80,
    segments: [
      { take: 'cutout', from: 'start', to: 'found', seconds: 2.4 },
      { take: 'cutout', from: 'brush-0.7', to: 'brush+0.25' },
      { take: 'cutout', from: 'brush+0.4', to: 'right', seconds: 2.2, view: HAIR },
      { take: 'cutout', from: 'white-0.3', to: 'mended', seconds: 2.6 },
      { take: 'cutout', from: 'picker+0.7', to: 'blue', seconds: 0.9 },
      { take: 'cutout', from: 'teal-0.3', to: 'teal+0.45' },
      { take: 'cutout', from: 'kept-0.1', to: 'kept+1.4' },
      { take: 'cutout', from: 'kept+1.4', to: 'kept+3.3', view: HAIR },
    ],
  },
};
