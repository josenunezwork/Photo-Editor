// Looks and live adjustments on the mountain lake, and the README's first picture.
import type { Clip, Still, Take } from './types';

export const takes: Record<string, Take> = {
  /** Looks change the photo as the pointer passes over them. */
  looks: {
    scheme: 'dark',
    models: false,
    prepare: async (s) => {
      await s.openPhoto('alpine-lake');
      await s.idle();
      await s.hover(await s.photo(0.5, 0.45), 0);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(500);
      await s.mark('looks');
      for (const look of ['Warm Sunset', 'B&W Film', 'Teal & Orange']) {
        await s.hover(s.role('button', new RegExp(`^Apply ${look}`)), 800);
        await s.page.locator('[data-look-previewing="true"]', { hasText: look }).waitFor({ timeout: 5000 });
        await s.pause(900);
        await s.mark(look);
      }
      await s.click(s.role('button', /^Apply Teal & Orange/), 100);
      await s.pause(1200);
    },
  },
};

export const stills: Record<string, Still> = {};

export const clips: Record<string, Clip> = {
  looks: { file: 'clip-looks.webp', width: 1280, fps: 15, segments: [{ take: 'looks', from: 'start', to: 'end' }] },
};
