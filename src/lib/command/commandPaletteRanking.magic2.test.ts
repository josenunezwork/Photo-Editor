import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { commandAliasKeywords } from './commandAliases';
import { commandPaletteRowAppliesAtOnce, firstActiveResultIndex, rankPaletteCommands, type PaletteCommand } from './commandPalette';
import { hubPaletteCommandAvailability } from '@/lib/shell/menuCommands';

/**
 * MAGIC2 P2 — the palette's real menu corpus (the pinned Pro-with-a-document menu tree, every leaf, then each
 * menu's palette-only rows, with its curated aliases joined on exactly as MenuBar does) ranked for ordinary command searches. The expected orders
 * below were recorded from the alias table as it stood before MAGIC2 added request phrases to it; adding an alias
 * must not move an ordinary search.
 */
interface PinnedItem { label: string; commandId?: string; menuOnly?: boolean; children?: PinnedItem[] }
interface PinnedSurface { surface: string; menus: Array<{ label: string; items: PinnedItem[]; paletteOnly?: PinnedItem[] }> }

const pin = JSON.parse(readFileSync(resolve(process.cwd(), 'src/ui/layout/MenuBar.menuTreePin.json'), 'utf8')) as PinnedSurface[];

function menuCorpus(): PaletteCommand[] {
  const surface = pin.find((entry) => entry.surface === 'pro-with-document');
  if (!surface) throw new Error('The menu pin has no pro-with-document surface.');
  const commands: PaletteCommand[] = [];
  const seen = new Set<string>();
  const visit = (group: string, items: readonly PinnedItem[]) => {
    for (const item of items) {
      if (item.label === '-' || item.menuOnly) continue;
      if (item.children) { visit(group, item.children); continue; }
      const title = item.label.replace(/^✓\s*/u, '').replace(/…$/u, '').trim();
      const id = item.commandId ?? `human:${group}:${title}`;
      if (seen.has(id)) continue;
      seen.add(id);
      commands.push({ id, title, group, keywords: commandAliasKeywords(title), enabled: true, run: () => {} });
    }
  };
  // MenuBar registers each menu's rows, then its palette-only rows (retired rows whose commands stay searchable).
  for (const menu of surface.menus) {
    visit(menu.label, menu.items);
    visit(menu.label, menu.paletteOnly ?? []);
  }
  return commands;
}

const corpus = menuCorpus();
const top = (query: string, count = 8) => rankPaletteCommands(corpus, query, count).map((match) => `${match.command.group} > ${match.command.title}`);

const ORDINARY_QUERIES = [
  'blur', 'levels', 'export', 'crop', 'curves', 'new layer', 'gaussian', 'sharpen', 'hue', 'rotate',
  'flip', 'text', 'undo', 'save', 'select all', 'invert', 'resize', 'contrast', 'duplicate',
] as const;

describe('MAGIC2 P2: ordinary command searches rank as before', () => {
  it('ranks ordinary searches exactly as before the request aliases', () => {
    expect(Object.fromEntries(ORDINARY_QUERIES.map((query) => [query, top(query)]))).toMatchInlineSnapshot(`
      {
        "blur": [
          "Filter > Gaussian Blur",
          "Filter > Box Blur",
          "Filter > Motion Blur",
          "Filter > Radial Blur",
          "Image > Surface Blur",
          "Image > Edge-Preserving Smooth (Anisotropic)",
          "Select > Feather",
          "Filter > Tilt-Shift",
        ],
        "contrast": [
          "Edit > Copy Contrast Summary",
          "Edit > Save Contrast Pair",
          "Image > Auto Contrast",
          "Image > Brightness-Contrast",
          "Edit > Set Readable Foreground",
          "Edit > Set Readable Background",
          "Edit > Copy Color CSS Tokens",
          "Image > Curves",
        ],
        "crop": [
          "Image > Crop to Selection",
          "Layer > Crop Layer to Canvas",
          "Layer > Crop Layer to Selection",
          "Image > Trim",
          "Layer > Fill Layer to Canvas",
          "Layer > Fill Layer to Selection",
        ],
        "curves": [
          "Image > Curves",
          "Layer > New Curves Adjustment Layer",
        ],
        "duplicate": [
          "Layer > Duplicate Layer",
          "Layer > Duplicate Layer With Options",
          "Layer > Duplicate Selected Layers",
        ],
        "export": [
          "File > Export Image",
          "File > Export OpenRaster (.ora)",
          "File > Export OpenRaster — Flattened (.ora)",
          "File > Export Photoshop (.psd)",
          "File > Quick Export",
          "File > Quick Export PNG",
          "File > Try Sample: Handoff",
          "Layer > Copy Layer Position CSS",
        ],
        "flip": [
          "Image > Flip Horizontal",
          "Image > Flip Vertical",
          "Layer > Flip Layer Horizontal",
          "Layer > Flip Layer Vertical",
        ],
        "gaussian": [
          "Filter > Gaussian Blur",
        ],
        "hue": [
          "Image > Hue-Saturation",
          "Edit > Sort Saved Palette by Hue",
          "Layer > New Hue-Saturation Adjustment Layer",
          "Select > Color Range",
        ],
        "invert": [
          "Image > Invert",
          "Select > Invert",
          "Layer > Invert Mask",
          "Image > Linear Invert",
          "Image > Solarize",
          "Select > Load Selection",
        ],
        "levels": [
          "Image > Levels",
          "Image > Auto Levels",
          "Layer > New Levels Adjustment Layer",
          "Image > Posterize",
        ],
        "new layer": [
          "Layer > New Layer",
          "Layer > New Curves Adjustment Layer",
          "Layer > New Exposure Adjustment Layer",
          "Layer > New Hue-Saturation Adjustment Layer",
          "Layer > New White Balance Adjustment Layer",
          "Layer > Stamp Visible",
        ],
        "resize": [
          "Image > Image Size",
          "Image > Canvas Size",
          "Edit > Free Transform",
          "Layer > Fit Layer to Canvas",
          "Layer > Fit Layer to Selection",
          "File > Prepare Image Sizes",
        ],
        "rotate": [
          "Image > Rotate 90° CW",
          "Image > Rotate 180°",
          "Image > Rotate 90° CCW",
          "Layer > Rotate Layer 90° CCW",
          "Layer > Rotate Layer 90° CW",
          "Edit > Free Transform",
          "Filter > Twirl",
        ],
        "save": [
          "File > Save to Projects",
          "File > Save Project File",
          "File > Save Project As",
          "Edit > Save Contrast Pair",
          "Edit > Save Recent Colors to Palette",
          "Edit > Save Last Picked Color",
          "Select > Save Selection",
          "Edit > Paste Saved Palette",
        ],
        "select all": [
          "Edit > Copy Editor Handoff Pack",
          "Select > Load Selection",
        ],
        "sharpen": [
          "Filter > Sharpen",
          "Filter > Unsharp Mask",
          "Filter > High Pass",
          "Image > Clarity",
        ],
        "text": [
          "Layer > Text to Selection",
          "Layer > Add Text Layer",
          "Layer > Center Text in Canvas",
          "Layer > Center Text Horizontally",
          "Layer > Center Text Vertically",
          "Layer > Fit Text to Canvas",
          "Layer > Fit Text to Selection",
          "Layer > Fit Text to Canvas Width",
        ],
        "undo": [
          "Edit > Undo",
          "Edit > Undo Saved Palette Change",
          "Edit > Step Backward",
          "Edit > Clear History",
          "Edit > Copy History Summary",
          "Window > Focus History Panel",
        ],
      }
    `);
  });
});

describe('MAGIC2 P2: request phrases find the command first', () => {
  it.each([
    ['remove the background', ['Select > Replace Background', 'Select > Subject', 'Select > Background']],
    ['select the subject', ['Select > Subject']],
    ['blur the background', ['Filter > Gaussian Blur']],
    ['straighten', ['Edit > Free Transform']],
    // Free Transform and Image Size tie on "resize" and keep their menu order, as they did before MAGIC2.
    ['resize for', ['Edit > Free Transform', 'Image > Image Size']],
    ['instagram sizes', ['File > Prepare Image Sizes']],
    ['marketplace', ['File > Make Marketplace-Ready Images']],
    ['amazon listing', ['File > Make Marketplace-Ready Images']],
  ] as const)('%s lists %j first', (query, expected) => {
    expect(new Set(top(query, expected.length))).toEqual(new Set(expected));
  });

  it('never lets an alias outrank a command whose title is the query', () => {
    const outranked = corpus.filter((command) => {
      const best = rankPaletteCommands(corpus, command.title, 1)[0];
      return best?.command.title.toLowerCase() !== command.title.toLowerCase();
    }).map((command) => command.title);
    expect(outranked).toEqual([]);
  });

  it('keeps the image adjustment first for invert and finds the mask commands by their own words', () => {
    expect(top('invert', 1)).toEqual(['Image > Invert']);
    expect(top('invert mask', 1)).toEqual(['Layer > Invert Mask']);
    // Creation keeps its command id when its visible title changes to Add Mask.
    const addMask = 'Layer > ' + corpus.find(command => command.id === 'editor.layer.add-white-layer-mask')!.title;
    const createRows = [addMask, 'Layer > Hide All', 'Layer > Reveal Selection', 'Layer > Hide Selection'];
    expect(top('mask', 5)).toContain(addMask);
    expect(top('mask', 4)).toEqual(createRows);
    expect(top('add mask', 4)).toEqual(createRows);
    expect(top('layer mask', 4)).toEqual(createRows);
    expect(top('add layer mask')).toEqual([addMask, 'Layer > Hide All']);
  });
});


describe('MAGIC2 P4: which rows say Applies', () => {
  const meta = (id: string, sideEffect: 'reversible-edit' | 'destructive' | 'view' | 'external', requiresInput = false) =>
    ({ id, requiresConfirmation: false, requiresInput, sideEffect, sideEffectSource: 'declared' as const });
  const row = (group: string, id: string, sideEffect: Parameters<typeof meta>[1], requiresInput = false): PaletteCommand =>
    ({ id, title: id, group, enabled: true, run: () => {}, automation: meta(id, sideEffect, requiresInput) });

  it('marks commands that change the photo the moment they run', () => {
    expect(commandPaletteRowAppliesAtOnce(row('Image', 'editor.image.auto-contrast', 'reversible-edit'))).toBe(true);
    expect(commandPaletteRowAppliesAtOnce(row('Filter', 'editor.filter.sharpen', 'reversible-edit'))).toBe(true);
    expect(commandPaletteRowAppliesAtOnce(row('Layer', 'editor.layer.flatten-image', 'destructive'))).toBe(true);
    expect(commandPaletteRowAppliesAtOnce(row('Edit', 'editor.edit.content-aware-fill', 'reversible-edit'))).toBe(true);
    expect(commandPaletteRowAppliesAtOnce({ id: 'preset:look:vivid', title: 'Vivid', group: 'Look Presets', enabled: true, run: () => {} })).toBe(true);
  });

  it('leaves dialogs, selection, swatches, History, view and file rows unmarked', () => {
    expect(commandPaletteRowAppliesAtOnce(row('Image', 'editor.image.levels', 'reversible-edit', true))).toBe(false);
    expect(commandPaletteRowAppliesAtOnce(row('Select', 'editor.select.all', 'reversible-edit'))).toBe(false);
    expect(commandPaletteRowAppliesAtOnce(row('Edit', 'editor.edit.set-readable-foreground', 'reversible-edit'))).toBe(false);
    expect(commandPaletteRowAppliesAtOnce(row('Edit', 'editor.edit.undo', 'reversible-edit'))).toBe(false);
    expect(commandPaletteRowAppliesAtOnce(row('View', 'editor.view.clear-guides', 'destructive'))).toBe(false);
    expect(commandPaletteRowAppliesAtOnce(row('File', 'editor.file.close-document', 'destructive'))).toBe(false);
    expect(commandPaletteRowAppliesAtOnce(row('Image', 'editor.image.copy-status', 'external'))).toBe(false);
    expect(commandPaletteRowAppliesAtOnce({ id: 'tool:crop', title: 'Crop', group: 'Tools', enabled: true, run: () => {} })).toBe(false);
  });
});

/**
 * The same corpus as the Project Hub with no document sees it: most commands unavailable, a few hub-safe ones
 * runnable. Match class outranks availability, so a runnable command that only an alias names no longer sits
 * above the commands the query spells.
 */
describe('Search rank on the Project Hub', () => {
  const hub = corpus.map((command) => ({ ...command, ...hubPaletteCommandAvailability(command, true, false) }));
  const hubTop = (query: string, count = 8) => rankPaletteCommands(hub, query, count).map((match) => match.command.title);

  it('lists the commands "exp" spells, not the runnable rows an alias fragment found', () => {
    const all = rankPaletteCommands(hub, 'exp', hub.length);
    expect(all[0]?.command.title).toBe('Exposure');
    expect(all.slice(0, 5).map((match) => match.command.title)).toEqual(['Exposure', 'Export Image', 'Export OpenRaster (.ora)', 'Export OpenRaster — Flattened (.ora)', 'Export Photoshop (.psd)']);
    expect(all.map((match) => match.command.title)).not.toContain('Try Sample: Handoff');
    expect(all.map((match) => match.command.title)).not.toContain('Use Pro Workspace');
    // Row 0 is named directly, so it stays active with its reason.
    expect(firstActiveResultIndex(all)).toBe(0);
  });

  it('lists the Export rows for "export", then the sample a whole alias word names', () => {
    expect(hubTop('export', 7)).toEqual([
      'Export Image', 'Export OpenRaster (.ora)', 'Export OpenRaster — Flattened (.ora)', 'Export Photoshop (.psd)',
      'Quick Export', 'Quick Export PNG', 'Try Sample: Handoff',
    ]);
  });

  it('puts Black & White first for "bl" and the commands "mask" spells above the Live Stack sample', () => {
    expect(hubTop('bl', 1)).toEqual(['Black & White']);
    expect(hubTop('bl', 12)).not.toContain('New');
    expect(hubTop('mask', 1)).toEqual(['Add Mask']);
  });

  it('leaves the editor order for exp, export, mask and rotate as it was', () => {
    expect(top('exp', 5)).toEqual(['Image > Exposure', 'File > Export Image', 'File > Export OpenRaster (.ora)', 'File > Export OpenRaster — Flattened (.ora)', 'File > Export Photoshop (.psd)']);
    expect(top('export', 7)).toEqual(['File > Export Image', 'File > Export OpenRaster (.ora)', 'File > Export OpenRaster — Flattened (.ora)', 'File > Export Photoshop (.psd)', 'File > Quick Export', 'File > Quick Export PNG', 'File > Try Sample: Handoff']);
    expect(top('mask', 3)).toEqual(['Layer > Add Mask', 'Layer > Hide All', 'Layer > Reveal Selection']);
    expect(top('rotate', 7)).toEqual(['Image > Rotate 90° CW', 'Image > Rotate 180°', 'Image > Rotate 90° CCW', 'Layer > Rotate Layer 90° CCW', 'Layer > Rotate Layer 90° CW', 'Edit > Free Transform', 'Filter > Twirl']);
  });
});
