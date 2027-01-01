import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { runFolder } from '../replay';
import type { Clip, Still, Take } from './types';

export const takes: Record<string, Take> = {
  card: {
    scheme: 'dark', models: false, size: { width: 1440, height: 900 },
    prepare: async (s) => {
      const bytes = (await readFile(join(runFolder(), 'cards', 'lamp.psd'))).toString('base64');
      await s.page.evaluate((data) => {
        const dropped = new DataTransfer();
        dropped.items.add(new File([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], 'Linen lamp.psd', { type: 'image/vnd.adobe.photoshop' }));
        for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dropped }));
      }, bytes);
      await s.anchor('editor-document-ready').waitFor({ timeout: 60_000 });
      await s.goto('editor', { ask: 'closed', workspace: 'pro' });
      await s.idle();
      await s.key('v');
      await s.hover({ x: 700, y: 760 }, 0);
      await s.tidy();
      await s.pause(600);
    },
    play: async (s) => {
      await s.pause(700);
      await s.mark('layers');
      await s.click(s.page.getByText('Title', { exact: true }).locator('visible=true').first(), 900);
      await s.pause(300);
      await s.click(s.role('button', 'Edit on Canvas'), 700);
      await s.pause(500);
      await s.mark('edit');
      await s.key('Meta+a');
      await s.type('Evening lamp', 75);
      await s.key('Meta+Enter');
      await s.mark('typed');
      await s.pause(500);
      await s.key('v');
      await s.pause(400);
      await s.drag([await s.photo(0.5, 0.45), await s.photo(0.5, 0.42), await s.photo(0.5, 0.4)], 900);
      await s.mark('moved');
      await s.click(s.role('button', /^Hand/), 600);
      await s.pause(2000);
    },
  },
};

export const stills: Record<string, Still> = {};

export const clips: Record<string, Clip> = {
  card: { file: 'clip-layers.webp', width: 1280, fps: 15, segments: [{ take: 'card', from: 'start+0.2', to: 'end' }] },
};
