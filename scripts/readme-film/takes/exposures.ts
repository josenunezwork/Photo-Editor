import type { SeedFile } from '../../drive/lib';
import { readPhotoPixels } from '../photos';
import { takeShots } from '../shots';
import type { Stage } from '../stage';
import type { Clip, Still, Take } from './types';

/** Three shots of the lake, 2.3 stops and a few pixels apart, and one that has nothing to do with it. */
async function lakeShots(): Promise<SeedFile[]> {
  const camera = { width: 2160, height: 1440, focal: 30, reach: 32, noise: 0.006 };
  const shots = takeShots(await readPhotoPixels('alpine-lake'), { ...camera, glare: 2 }, [
    { name: 'Lake dark', yaw: 0.06, pitch: -0.05, roll: 0.09, stops: -3.3 },
    { name: 'Lake', yaw: 0, pitch: 0, roll: 0, stops: -1 },
    { name: 'Lake bright', yaw: -0.07, pitch: 0.06, roll: -0.1, stops: 1.3 },
  ]);
  return [...shots, ...takeShots(await readPhotoPixels('green-mug'), { ...camera, glare: 0 }, [{ name: 'Coffee', yaw: 0, pitch: 0, roll: 0, stops: 0 }])];
}

const row = (s: Stage, name: string) => s.anchor('layers-panel').getByText(name, { exact: true }).first();

export const takes: Record<string, Take> = {
  exposures: {
    scheme: 'dark',
    models: false,
    prepare: async (s) => {
      const [dark, middle, bright, coffee] = await lakeShots();
      await s.openPhoto(dark!);
      for (const shot of [coffee!, bright!, middle!]) await s.openPhoto(shot, { as: 'layer' });
      await s.idle();
      await s.click(s.anchor('layers-panel').getByText('Layer tools', { exact: true }).first(), 0);
      await s.hover({ x: 960, y: 250 }, 0);
      await s.idle();
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(500);
      await s.click(row(s, 'Lake'), 450);
      await s.page.keyboard.down('Shift');
      await s.click(row(s, 'Lake dark'), 500);
      await s.page.keyboard.up('Shift');
      await s.pause(200);
      await s.mark('chosen');
      await s.click(s.role('button', /^Photographic Merge/), 500);
      await s.mark('asked');
      await s.page.locator('[data-exposure-fusion-preview-notice]').waitFor({ timeout: 20_000 });
      await s.mark('window');
      await s.pause(1300);
      const balance = s.page.getByRole('slider', { name: 'Tone balance' });
      await s.slide(balance, [0], 500, 500);
      await s.mark('natural');
      await s.slide(balance, [1], 1300, 600);
      await s.mark('strong');
      await s.click(s.role('button', /^(Keep|Merge)$/), 600);
      await s.mark('pressed');
      await s.page.locator('[data-layer-photographic-merge-dialog]').waitFor({ state: 'hidden', timeout: 30_000 });
      await s.mark('merged');
      await s.pause(900);
      await s.click(s.role('button', /^Dismiss/), 500);
      await s.pause(300);
      await s.mark('clear');
      const eye = await s.point(row(s, 'HDR Merge'));
      await s.hover({ x: 1021, y: eye.y }, 500);
      await s.mark('eye');
      await s.click({ x: 1021, y: eye.y }, 0);
      await s.pause(1100);
      await s.mark('before');
      await s.click({ x: 1021, y: eye.y }, 0);
      await s.pause(2000);
    },
  },
};

export const stills: Record<string, Still> = {};

const TONE = { x: 285, y: 90, width: 710 };

export const clips: Record<string, Clip> = {
  exposures: { file: 'clip-exposures.webp', width: 1280, fps: 15, segments: [
    { take: 'exposures', from: 'start+0.5', to: 'window+0.2' },
    { take: 'exposures', from: 'window+0.5', to: 'window+1.2', view: TONE },
    { take: 'exposures', from: 'natural-0.6', to: 'strong-0.1', view: TONE },
    { take: 'exposures', from: 'strong+0.4', to: 'pressed+0.1' },
    { take: 'exposures', from: 'merged', to: 'merged+0.9', caption: 'Short wait cut' },
    { take: 'exposures', from: 'eye', to: 'end-0.5' },
  ] },
};
