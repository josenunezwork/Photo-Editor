// Pictures of editing one photo: layers, selections, repair, color, text and shape.
import type { CanonicalScreenshotName } from '../../docs-screenshot-manifest';
import { STILLS } from '../../readme-film/takes';
import { menu } from '../../readme-film/takes/hand';
import { addAdjustment, bendCurve, openWith, playTo, settle, type Still } from '../picture';

/** The lake at dusk with a headline behind its mountain: the README's first picture, with every kind of layer in it. */
const dusk = STILLS.editor!.prepare;

/** The right half of a scratch across the sky of `old-print`, as far as the brush has come, in shares of the photo. */
const HALF_A_SCRATCH = [[0.655, 0.054], [0.68, 0.087], [0.706, 0.122], [0.733, 0.152], [0.764, 0.178]] as const;

export const editing = {
  'overview-window.webp': {
    models: true,
    view: { x: 0, y: 0, width: 1280 },
    prepare: async (s) => {
      await dusk(s);
      await settle(s);
    },
    // Top row, second row, tools, tabs, view, panels, bottom row: the order of the table on the page.
    numbers: [{ x: 640, y: 20 }, { x: 762, y: 60 }, { x: 78, y: 250 }, { x: 330, y: 97 }, { x: 572, y: 744 }, { x: 1130, y: 96 }, { x: 330, y: 777 }],
  },
  'layers-panel.webp': {
    models: true,
    view: { x: 720, y: 76, width: 560 },
    prepare: async (s) => {
      await dusk(s);
      const row = (name: string) => s.anchor('layers-panel').getByText(name, { exact: true }).first();
      await s.click(row('First light on the lake'), 0);
      await s.pause(300);
      await s.key('6'); // 60% opacity
      await s.pause(400);
      await s.hover(row('Alpine lake'), 0);
      await s.click(s.role('button', /^Lock layer Alpine lake/), 0);
      await s.click(row('Dusk'), 0);
      await settle(s);
    },
  },
  'layers-put-behind.webp': {
    models: true,
    view: { x: 120, y: 72, width: 1160 },
    prepare: async (s) => {
      await playTo(s, 'behind', 'done');
      await settle(s);
    },
  },
  'selections-subject.webp': {
    models: true,
    view: { x: 52, y: 150, width: 920 },
    prepare: async (s) => {
      await s.openPhoto('portrait-curls');
      await s.idle();
      await menu(s, 'Select', /^Subject/);
      await s.role('button', /Mask from Selection/).waitFor();
      await settle(s);
    },
  },
  'selections-refine-edge.webp': {
    models: true,
    held: true,
    view: { x: 60, y: 113, width: 906 },
    prepare: (s) => playTo(s, 'cutout', 'right'),
  },
  'painting-heal.webp': {
    held: true,
    view: { x: 452, y: 168, width: 480 },
    prepare: async (s) => {
      await openWith(s, 'old-print', 'j');
      const size = async () => Number(await s.role('slider', /size/i).getAttribute('aria-valuenow'));
      for (let press = 0; press < 40 && (await size()) < 64; press += 1) await s.key(']');
      const path = await Promise.all(HALF_A_SCRATCH.map(([x, y]) => s.photo(x, y)));
      await s.hover(path[0]!, 0);
      await s.page.mouse.down();
      for (const { x, y } of path) await s.pointer.to(x, y, 200);
      await s.pause(1200);
    },
  },
  'painting-specks.webp': {
    view: { x: 52, y: 150, width: 936 },
    prepare: async (s) => {
      await openWith(s, 'old-print', 'j');
      await menu(s, 'Edit', /^Find Specks/);
      await s.role('button', /^Clean \d+ Specks/).waitFor();
      await settle(s);
    },
  },
  'adjustments-curves.webp': {
    view: { x: 480, y: 221, width: 800 },
    prepare: async (s) => {
      await openWith(s, 'desk-lamp3', 'v');
      await addAdjustment(s, 'Curves');
      await bendCurve(s, [{ from: [0.75, 0.25], to: [0.75, 0.16] }, { from: [0.25, 0.75], to: [0.25, 0.86] }]);
      await settle(s);
    },
  },
  'looks-grid.webp': {
    held: true,
    view: { x: 536, y: 262, width: 744 },
    prepare: async (s) => {
      await openWith(s, 'brunch', 'v');
      // Four rows of looks in view.
      await s.hover({ x: 1136, y: 640 }, 0);
      await s.page.mouse.wheel(0, 130);
      await s.idle();
      await s.hover(s.role('button', /^Apply Cool Cinematic/), 300);
      await s.page.locator('[data-look-previewing="true"]').waitFor();
      await s.pause(700);
    },
  },
  'filters-all.webp': {
    view: { x: 211, y: 60, width: 860 },
    prepare: async (s) => {
      await openWith(s, 'beach-dog', 'v');
      await menu(s, 'Filter', /^All Filters/);
      await s.page.waitForFunction(() => {
        const tiles = [...document.querySelectorAll('[data-filter-tile]')].slice(0, 20);
        return tiles.length === 20 && tiles.every((tile) => tile.querySelector('canvas'));
      }, null, { timeout: 60_000 });
      await settle(s);
    },
  },
  'text-styles.webp': {
    held: true,
    view: { x: 100, y: 40, width: 860 },
    prepare: async (s) => {
      await openWith(s, 'alpine-lake', 't');
      await s.click(s.role('button', /^Swap/), 0);
      await s.click(await s.photo(0.08, 0.12), 0);
      await s.pause(400);
      await s.type('First light', 10);
      await s.key('Meta+Enter');
      await s.pause(500);
      await s.click(s.role('spinbutton', 'Text font size'), 0);
      await s.key('Meta+a');
      await s.type('300', 5);
      await s.key('Enter');
      await s.pause(500);
      await s.click(s.role('button', /^Text style/), 0);
      await s.pause(1500);
      await s.idle();
    },
  },
  'crop.webp': {
    view: { x: 0, y: 42, width: 1088 },
    prepare: async (s) => {
      await openWith(s, 'beach-dog', 'c');
      await s.click(s.role('radio', '4:5'), 0);
      await s.pause(500);
      // Sideways, until the whole dog is in it.
      await s.drag([await s.photo(0.5, 0.2), await s.photo(0.6, 0.2)], 400);
      await settle(s);
    },
  },
  'sizes.webp': {
    models: true,
    view: { x: 160, y: 20, width: 960 },
    prepare: async (s) => {
      await playTo(s, 'sizes', 'chosen');
      await settle(s);
    },
  },
  'pixel-provenance.webp': {
    view: { x: 176, y: 110, width: 928 },
    prepare: async (s) => {
      await openWith(s, 'alpine-lake', 'v');
      await addAdjustment(s, 'Curves');
      await bendCurve(s, [{ from: [0.75, 0.25], to: [0.75, 0.12] }]);
      await addAdjustment(s, 'Vibrance');
      await s.slide(s.role('slider', 'Vibrance'), [0.9], 200, 100);
      await s.idle();
      await menu(s, 'View', /^Diagnostics/);
      await s.click(s.role('menuitem', /^Inspect Pixel Provenance/), 0);
      await s.click(await s.photo(0.85, 0.2), 0); // the blue of the sky
      await s.pause(1200);
      await s.click(s.page.getByRole('dialog').locator('summary').filter({ hasText: /^Curves/ }), 0);
      await s.pause(400);
      await settle(s, { x: 20, y: 796 });
    },
  },
  'before-and-after.webp': {
    view: { x: 64, y: 157, width: 912 },
    prepare: async (s) => {
      await playTo(s, 'heal', 'restored');
      await s.click(s.role('button', 'Show Before and After'), 0);
      await s.pause(700);
      await settle(s);
    },
  },
} as const satisfies Partial<Record<CanonicalScreenshotName, Still>>;
