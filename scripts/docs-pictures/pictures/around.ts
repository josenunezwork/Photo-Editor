// Pictures of what stands around the photo: start, color, history, export, search, preferences, projects, automations.
import type { CanonicalScreenshotName } from '../../docs-screenshot-manifest';
import { STILLS } from '../../readme-film/takes';
import { menu } from '../../readme-film/takes/hand';
import { openWith, playTo, settle, toggle, type Still } from '../picture';

export const around = {
  'start-page.webp': {
    view: { x: 0, y: 0, width: 1280 },
    prepare: async (s) => {
      for (const photo of ['green-sofa', 'coral-shoe', 'portrait-curls', 'city-rain', 'brunch', 'alpine-lake']) {
        await s.openPhoto(photo);
        await s.idle();
      }
      await s.goto('hub');
      await s.pause(1500);
      await settle(s);
    },
  },
  'color-picker.webp': {
    view: { x: 0, y: 274, width: 800 },
    prepare: async (s) => {
      await openWith(s, 'brunch', 'b');
      await s.click(s.role('button', /^Foreground color/), 0);
      await s.pause(900);
      // Of the colors found in the photo the one with the most red over green: its berries.
      const found = s.page.getByRole('button', { name: /^Use #/ });
      const redness = (await found.evaluateAll((all) => all.map((one) => Number(`0x${one.getAttribute('aria-label')!.slice(5, 9)}`)))).map((pair) => (pair >> 8) - (pair & 255));
      await s.click(found.nth(redness.indexOf(Math.max(...redness))), 0);
      await s.pause(500);
      await s.hover({ x: 160, y: 795 }, 0);
      await s.idle();
    },
  },
  'history-panel.webp': {
    view: { x: 640, y: 80, width: 640 },
    prepare: async (s) => {
      await openWith(s, 'green-sofa', 'v');
      await menu(s, 'Image', /^Auto Color/);
      await s.idle();
      await s.click(s.role('button', /^Apply Warm Sunset/), 0);
      await s.idle();
      await menu(s, 'Image', /^Rotate & Flip/);
      await s.click(s.role('menuitem', /^Flip Image Horizontal/), 0);
      await s.idle();
      await s.click(s.role('button', /^Apply B&W Film/), 0);
      await s.idle();
      await s.click(s.role('button', 'History panel'), 0);
      await s.pause(800);
      await s.page.getByText('History', { exact: true }).last().click({ button: 'right' });
      await s.click(s.role('menuitem', 'Fold the Others'), 0);
      await s.pause(800);
      await s.click(s.role('option', /Apply Warm Sunset/), 0);
      await s.pause(800);
      await settle(s);
    },
  },
  'export.webp': {
    view: { x: 0, y: 0, width: 1280 },
    prepare: async (s) => {
      await openWith(s, 'seaside-1960s', 'v');
      await menu(s, 'File', /^Export Image/);
      await s.pause(2500);
      await settle(s);
    },
  },
  'search-commands.webp': {
    view: { x: 200, y: 60, width: 880 },
    prepare: async (s) => {
      await openWith(s, 'alpine-lake', 'v');
      await s.key('Meta+k');
      await s.pause(400);
      await s.type('blur', 10);
      await s.pause(900);
    },
  },
  'preferences.webp': {
    view: { x: 140, y: 88, width: 1000 },
    prepare: async (s) => {
      await openWith(s, 'alpine-lake', 'v');
      await menu(s, 'Edit', /^Preferences/);
      await s.pause(1200);
      await settle(s);
    },
  },
  'projects.webp': {
    view: { x: 0, y: 0, width: 1280 },
    prepare: async (s) => {
      await STILLS.hub!.prepare(s);
      await settle(s);
    },
  },
  'project-photos.webp': {
    view: { x: 170, y: 96, width: 1110 },
    prepare: async (s) => {
      await STILLS.project!.prepare(s);
      // Stars, a pick and a reject on four of the photos.
      const photos = s.page.getByRole('gridcell').locator('img');
      for (const [index, keys] of [[0, '5'], [1, '4'], [2, '5p'], [6, 'x']] as const) {
        await s.click(photos.nth(index), 0);
        for (const key of keys) await s.key(key);
        await s.pause(300);
      }
      await s.key('Escape');
      await settle(s);
    },
  },
  'shop-ready.webp': {
    models: true,
    view: { x: 170, y: 100, width: 1110 },
    prepare: async (s) => {
      await playTo(s, 'shop', 'grid');
      await settle(s);
    },
  },
  'shop-ready-one.webp': {
    models: true,
    view: { x: 52, y: 84, width: 1140 },
    prepare: async (s) => {
      await openWith(s, 'navy-backpack', 'v');
      await menu(s, 'Image', /^Make Shop-Ready/);
      await s.page.locator('[data-shop-ready-card="done"]').waitFor({ timeout: 60_000 });
      await s.idle();
      // The same photo once more, as it was taken, beside the finished one.
      await s.openPhoto('navy-backpack');
      await toggle(s, 'Window', /^All Panels/);
      await toggle(s, 'View', /^Two Up/);
      await s.pause(700);
      await settle(s);
    },
  },
  'automation-samples.webp': {
    models: true,
    view: { x: 96, y: 8, width: 1088 },
    prepare: async (s) => {
      await playTo(s, 'record', 'previewed');
      await settle(s);
    },
  },
} as const satisfies Partial<Record<CanonicalScreenshotName, Still>>;
