// One edit recorded on one photo, then repeated on a whole project and exported.
import type { Locator } from '@playwright/test';

import type { Stage } from '../stage';
import { openTile } from './hand';
import type { Clip, Still, Take } from './types';

const ARRIVALS = [
  ['cat-sneaker', 'Sneaker'], ['cat-lamp', 'Lamp'], ['cat-mug', 'Mug'], ['cat-basket', 'Basket'],
  ['cat-candle', 'Candle'], ['cat-cushion', 'Cushion'], ['cat-bowl', 'Bowl'], ['cat-vase', 'Vase'],
] as const;

/** A click on something that must already be there: a wrong step fails in seconds instead of a minute. */
async function press(s: Stage, target: Locator, ms: number): Promise<void> {
  await target.waitFor({ timeout: 5000 });
  for (let wait = 0; !(await target.isEnabled()); wait += 1) {
    if (wait === 50) throw new Error(`Stays disabled: ${target.toString()}`);
    await s.pause(100);
  }
  await s.click(target, ms);
}

async function addAdjustment(s: Stage, name: string): Promise<void> {
  await press(s, s.role('button', 'Add'), 800);
  await s.pause(1200);
  await s.mark(`picker ${name}`);
  const tile = s.page.getByLabel(new RegExp(`^Add ${name} to `)).locator('visible=true').first();
  await press(s, tile, 800);
  await s.pause(700);
}

export const takes: Record<string, Take> = {
  record: {
    scheme: 'dark',
    models: true,
    prepare: async (s) => {
      // The drive library answers the system folder picker as if it were closed. Without a picker, as in Safari and
      // Firefox, the app exports a zip, and that is what this take shows.
      await s.page.evaluate(() => { Reflect.deleteProperty(window, 'showDirectoryPicker'); });
      await s.photoProject({ name: 'New arrivals', photos: ARRIVALS });
      await s.idle();
      await press(s, s.role('button', 'Not Now'), 0);
      // The note that they were added can come seconds later.
      await s.page.getByText(/^8 photos added to/).first().waitFor({ timeout: 8000 }).catch(() => undefined);
      await s.pause(600);
      await s.tidy();
    },
    play: async (s) => {
      await s.pause(300);
      await s.hover(s.role('button', 'Cushion'), 900);
      await s.pause(300);
      await s.mark('open');
      await openTile(s, 'Cushion');
      await s.goto('editor', { ask: 'closed', workspace: 'pro' });
      await s.idle();
      // Three open panels leave no room for History beside a second adjustment, and a recording ends when History folds.
      await press(s, s.role('button', /^Layers panel$/), 0);
      await press(s, s.role('button', /^History panel$/), 0);
      await s.pause(600);
      await s.hover(await s.photo(0.9, 0.7), 0);
      await s.tidy();
      await s.mark('photo');
      await s.pause(500);
      await press(s, s.anchor('history-record'), 700);
      await s.pause(600);
      await s.mark('recording');
      await addAdjustment(s, 'Desaturate');
      await s.mark('desaturated');
      await addAdjustment(s, 'Brightness-Contrast');
      await s.slide(s.role('slider', 'Contrast'), [0.57], 700, 200);
      await s.pause(500);
      await s.mark('edited');
      await press(s, s.role('button', 'Stop'), 900);
      await s.pause(900);
      await s.mark('stopped');
      await press(s, s.role('textbox', 'Name'), 800);
      await s.key('Meta+a');
      await s.type('Black and white', 50);
      await s.pause(300);
      await s.mark('named');
      await press(s, s.role('button', 'Save as Automation'), 900);
      await s.role('button', 'Run on this project').waitFor();
      await s.pause(600);
      await s.mark('saved');
      await press(s, s.role('button', 'Run on this project'), 500);
      await s.pause(2000);
      await s.mark('project');
      for (const name of ['Mug', 'Cushion', 'Bowl']) await press(s, s.role('checkbox', name), 450);
      await press(s, s.role('button', 'Preview Samples'), 600);
      await s.mark('samples');
      const approvals = s.page.getByRole('checkbox', { name: 'Looks right' });
      await approvals.nth(2).waitFor({ timeout: 40_000 });
      await s.pause(300);
      await s.mark('previewed');
      await s.pause(900);
      for (const index of [0, 1, 2]) await press(s, approvals.nth(index), 450);
      await s.pause(200);
      await s.mark('approved');
      await press(s, s.role('button', 'Save for This Project'), 700);
      const check = s.role('button', 'Check Photos');
      await check.waitFor({ timeout: 20_000 });
      await s.pause(300);
      await s.mark('check');
      await press(s, check, 700);
      const exportReady = s.role('button', /^Export Ready Photos/);
      await exportReady.waitFor({ timeout: 40_000 });
      await s.pause(300);
      await s.mark('checked');
      await s.pause(900);
      await press(s, exportReady, 800);
      await s.pause(500);
      await s.hover({ x: 1150, y: 215 }, 600);
      await s.page.getByText(/^Exported \d+ photos as a zip/).first().waitFor({ timeout: 40_000 });
      await s.pause(300);
      await s.mark('exported');
      await s.pause(2500);
    },
  },
};

export const stills: Record<string, Still> = {};

const EDITOR = { x: 280, y: 48, width: 1000 };
const PROJECT = { x: 160, y: 80, width: 1120 };
const SAVE = { x: 120, y: 130, width: 1040 };
const RUN = { x: 80, y: 90, width: 1120 };

export const clips: Record<string, Clip> = {
  record: {
    file: 'record-automation.webp', width: 1280, fps: 15, quality: 84,
    segments: [
      { take: 'record', from: 'start', to: 'open+0.1', view: PROJECT, caption: 'Eight product photos' },
      { take: 'record', from: 'photo+0.4', to: 'recording-0.1', view: EDITOR, caption: 'Open one and press Record' },
      { take: 'record', from: 'picker Desaturate-0.3', to: 'desaturated', view: EDITOR, caption: 'Edit it once' },
      { take: 'record', from: 'edited-2.1', to: 'edited', view: EDITOR, caption: 'Edit it once' },
      { take: 'record', from: 'stopped-0.7', to: 'saved-0.3', seconds: 2.5, view: SAVE, caption: 'Stop, name it, save it' },
      { take: 'record', from: 'samples-2.6', to: 'samples-0.2', seconds: 1.2, view: RUN, caption: 'Run it on the project: three samples first' },
      { take: 'record', from: 'previewed-0.1', to: 'approved', seconds: 2, view: RUN, caption: 'Run it on the project: three samples first' },
      { take: 'record', from: 'check+0.4', to: 'checked-0.3', seconds: 1.3, view: RUN, caption: 'Then every photo' },
      { take: 'record', from: 'checked', to: 'checked+1.7', view: RUN, caption: 'All eight ready to export' },
      { take: 'record', from: 'exported', to: 'end-0.2', view: RUN, caption: 'Exported' },
    ],
  },
};
