import { readPhotoPixels } from '../photos';
import { takeShots } from '../shots';
import { ASIDE } from './hand';
import type { Clip, Still, Take } from './types';

export const takes: Record<string, Take> = {
  panorama: {
    scheme: 'dark',
    models: false,
    prepare: async (s) => {
      const shots = takeShots(await readPhotoPixels('green-sofa'), { width: 1200, height: 1800, focal: 33, reach: 50, glare: 0, noise: 0.004 }, [
        { name: 'Room left', yaw: -25, pitch: 0.8, roll: 1.2, stops: -0.1 },
        { name: 'Room middle', yaw: 0.6, pitch: -0.7, roll: -0.9, stops: 0 },
        { name: 'Room right', yaw: 25.5, pitch: 0.6, roll: 1, stops: 0.1 },
      ]);
      await s.photoProject({ name: 'Living room', photos: shots });
      await s.idle();
      await s.click(s.role('button', 'Not Now'), 0);
      await s.click(s.page.locator('[data-project-view-trigger]'), 0);
      await s.click(s.page.getByRole('group', { name: 'Size' }).getByRole('button').last(), 0);
      await s.key('Escape');
      await s.hover({ x: 1050, y: 650 }, 0);
      await s.pause(500);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(1500);
      await s.click(s.role('button', 'Select Photos'), 500);
      await s.pause(250);
      await s.click(s.role('button', 'Select All'), 700);
      await s.pause(300);
      await s.mark('chosen');
      await s.click(s.role('button', 'More Selection Actions'), 450);
      await s.pause(300);
      await s.click(s.role('menuitem', /^Panorama/), 500, { fx: 0.2 });
      await s.mark('asked');
      await s.page.locator('[data-panorama-preview]').waitFor({ timeout: 20_000 });
      await s.mark('joined');
      await s.pause(1900);
      await s.click(s.role('button', 'Create'), 800);
      await s.mark('pressed');
      await s.anchor('editor-document-ready').waitFor({ timeout: 20_000 });
      await s.idle();
      await s.tidy();
      await s.mark('open');
      await s.hover(ASIDE, 500);
      await s.pause(2600);
    },
  },
};

export const stills: Record<string, Still> = {};

const SHOTS = { x: 180, y: 180, width: 810 };
const WINDOW = { x: 110, y: 65, width: 1060 };
const RESULT = { x: 50, y: 110, width: 940 };

export const clips: Record<string, Clip> = {
  panorama: { file: 'clip-panorama.webp', width: 1280, fps: 15, segments: [
    { take: 'panorama', from: 'start+0.1', to: 'start+1.6', view: SHOTS },
    { take: 'panorama', from: 'start+1.7', to: 'joined' },
    { take: 'panorama', from: 'joined+0.2', to: 'joined+1.9', view: WINDOW },
    { take: 'panorama', from: 'pressed-0.6', to: 'pressed+0.1', view: WINDOW },
    { take: 'panorama', from: 'open', to: 'open+0.9', view: RESULT, caption: 'Short wait cut' },
    { take: 'panorama', from: 'open+1', to: 'end-0.1', view: RESULT },
  ] },
};
