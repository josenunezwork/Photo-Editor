import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { runFolder } from '../replay';
import { menu, noHints } from './hand';
import type { Clip, Still, Take } from './types';

export const takes: Record<string, Take> = {
  card: {
    scheme: 'dark', models: false, size: { width: 1440, height: 900 },
    prepare: async (s) => {
      // Without the system's own dialog, Save puts the file into the downloads.
      await s.page.evaluate(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
      const bytes = (await readFile(join(runFolder(), 'cards', 'lamp.psd'))).toString('base64');
      await s.page.evaluate((data) => {
        const dropped = new DataTransfer();
        dropped.items.add(new File([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], 'Linen lamp.psd', { type: 'image/vnd.adobe.photoshop' }));
        for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dropped }));
      }, bytes);
      await s.anchor('editor-document-ready').waitFor({ timeout: 60_000 });
      await s.goto('editor', { ask: 'closed', workspace: 'pro' });
      await s.idle();
      await noHints(s);
      await s.hover({ x: 700, y: 860 }, 0);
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
      await s.click(s.role('button', /^Hand/), 600);
      await s.mark('save');
      await menu(s, 'File', /^Save to Projects/);
      await s.pause(1200);
      await s.mark('saved');
      await s.hover({ x: 300, y: 790 }, 600);
      await s.pause(2000);
    },
  },
};

export const stills: Record<string, Still> = {};

export const clips: Record<string, Clip> = {
  card: { file: 'clip-layers.webp', width: 1280, fps: 15, segments: [
    { take: 'card', from: 'start+0.2', to: 'edit+0.1' },
    { take: 'card', from: 'edit+0.2', to: 'save-0.2', view: { x: 240, y: 420, width: 700 } },
    { take: 'card', from: 'save+0.3', to: 'end' },
  ] },
};
