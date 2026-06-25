import { describe, expect, it } from 'vitest';

import { commandAliasKeywords, mergeCommandKeywords } from './commandAliases';
import { rankPaletteCommands, type PaletteCommand } from './commandPalette';

function makeCommand(title: string, group: string, keywords?: string): PaletteCommand {
  return {
    id: `${group}:${title}`,
    title,
    group,
    keywords,
    enabled: true,
    run: () => {},
  };
}

describe('commandAliasKeywords', () => {
  it('returns curated synonyms for a known title', () => {
    expect(commandAliasKeywords('New')).toContain('new document');
    expect(commandAliasKeywords('Image Size')).toContain('resize');
    expect(commandAliasKeywords('Desaturate')).toContain('grayscale');
    expect(commandAliasKeywords('Gaussian Blur')).toContain('soften');
  });

  it('normalizes case and surrounding whitespace', () => {
    expect(commandAliasKeywords('  gaussian blur  ')).toBe(commandAliasKeywords('Gaussian Blur'));
    expect(commandAliasKeywords('IMAGE SIZE')).toBe(commandAliasKeywords('Image Size'));
  });

  it('returns undefined for titles without curated aliases', () => {
    expect(commandAliasKeywords('Totally Unknown Command')).toBeUndefined();
  });
});

describe('mergeCommandKeywords', () => {
  it('merges base keywords with curated aliases and de-duplicates', () => {
    const merged = mergeCommandKeywords('Color Picker', 'tool select');
    expect(merged).toBeDefined();
    const parts = merged!.split(' ');
    expect(parts).toContain('tool');
    expect(parts).toContain('select');
    expect(parts).toContain('eyedropper');
    // No duplicates.
    expect(new Set(parts).size).toBe(parts.length);
  });

  it('keeps base keywords when the title has no aliases', () => {
    expect(mergeCommandKeywords('Totally Unknown Command', 'tool select')).toBe('tool select');
  });

  it('returns undefined when neither base nor aliases apply', () => {
    expect(mergeCommandKeywords('Totally Unknown Command')).toBeUndefined();
  });
});

describe('alias-driven palette ranking', () => {
  const commands: PaletteCommand[] = [
    makeCommand('Image Size', 'Image', commandAliasKeywords('Image Size')),
    makeCommand('Canvas Size', 'Image', commandAliasKeywords('Canvas Size')),
    makeCommand('New', 'File', commandAliasKeywords('New')),
    makeCommand('Desaturate', 'Image', commandAliasKeywords('Desaturate')),
    makeCommand('Black & White', 'Image', commandAliasKeywords('Black & White')),
    makeCommand('Gaussian Blur', 'Filter', commandAliasKeywords('Gaussian Blur')),
    makeCommand('Unsharp Mask', 'Sharpen', commandAliasKeywords('Unsharp Mask')),
    makeCommand('Color Picker', 'Tools', mergeCommandKeywords('Color Picker', 'tool select')),
    makeCommand('Keyboard Shortcuts', 'Help', commandAliasKeywords('Keyboard Shortcuts')),
    makeCommand('New Layer', 'Layer', commandAliasKeywords('New Layer')),
    makeCommand('New Group', 'Layer', commandAliasKeywords('New Group')),
    makeCommand('Add Text Layer', 'Layer', commandAliasKeywords('Add Text Layer')),
    makeCommand('New Curves Adjustment Layer', 'Layer', commandAliasKeywords('New Curves Adjustment Layer')),
    makeCommand('New Levels Adjustment Layer', 'Layer', commandAliasKeywords('New Levels Adjustment Layer')),
    makeCommand('Show Only This Layer', 'Layer', commandAliasKeywords('Show Only This Layer')),
    makeCommand('Add Mask from Selection', 'Layer', commandAliasKeywords('Add Mask from Selection')),
    makeCommand('Merge Down', 'Layer', commandAliasKeywords('Merge Down')),
  ];

  function titlesFor(query: string): string[] {
    return rankPaletteCommands(commands, query).map((match) => match.command.title);
  }

  it('surfaces Image Size for "resize"', () => {
    expect(titlesFor('resize')).toContain('Image Size');
  });

  it('surfaces File New for document and canvas creation phrases', () => {
    expect(titlesFor('new document')[0]).toBe('New');
    expect(titlesFor('new canvas')[0]).toBe('New');
  });

  it('surfaces grayscale commands for "grayscale"', () => {
    const titles = titlesFor('grayscale');
    expect(titles).toContain('Desaturate');
    expect(titles).toContain('Black & White');
  });

  it('surfaces Gaussian Blur for "soften"', () => {
    expect(titlesFor('soften')).toContain('Gaussian Blur');
  });

  it('surfaces the Color Picker tool for "eyedropper"', () => {
    expect(titlesFor('eyedropper')).toContain('Color Picker');
  });

  it('surfaces Keyboard Shortcuts for "hotkeys"', () => {
    expect(titlesFor('hotkeys')).toContain('Keyboard Shortcuts');
  });

  it('surfaces layer creation commands for natural creation phrases', () => {
    expect(titlesFor('create raster layer')[0]).toBe('New Layer');
    expect(titlesFor('create group')[0]).toBe('New Group');
    expect(titlesFor('create text')[0]).toBe('Add Text Layer');
  });

  it('surfaces adjustment-layer creation by workflow intent', () => {
    expect(titlesFor('create adjustment')).toContain('New Curves Adjustment Layer');
    expect(titlesFor('histogram adjustment')[0]).toBe('New Levels Adjustment Layer');
  });

  it('surfaces mask and visibility workflow phrases', () => {
    expect(titlesFor('mask selection')[0]).toBe('Add Mask from Selection');
    expect(titlesFor('solo layer')[0]).toBe('Show Only This Layer');
  });

  it('surfaces merge-down for flattening layer intent', () => {
    expect(titlesFor('combine layer below')[0]).toBe('Merge Down');
  });

  it('still ranks a direct title match above a synonym-only match', () => {
    // "blur" is in the Gaussian Blur title and only an alias of Unsharp Mask? No —
    // ensure the titled command wins for its own name.
    expect(titlesFor('gaussian')[0]).toBe('Gaussian Blur');
  });

  it('does not return commands that match neither title nor alias', () => {
    expect(titlesFor('zzzznotacommand')).toHaveLength(0);
  });
});

describe('whole-layer algorithm op aliases', () => {
  const ops = [
    'Ink Sketch (XDoG)',
    'Denoise (Non-Local Means)',
    'Retinex (MSRCR)',
    'Edge-Preserving Smooth (Anisotropic)',
    'Stipple (Weighted Voronoi)',
    'Painterly (Anisotropic Kuwahara)',
    'CMYK Halftone',
    'Canny Edges',
    'Normal Map',
    'Total Variation Denoise',
    'Crosshatch Sketch',
    'Median Filter',
    'Pixel Art',
  ];
  const commands: PaletteCommand[] = ops.map((t) => makeCommand(t, 'Image', commandAliasKeywords(t)));
  const titlesFor = (q: string) => rankPaletteCommands(commands, q).map((m) => m.command.title);

  it('curates aliases for every new op', () => {
    for (const t of ops) expect(commandAliasKeywords(t)).toBeDefined();
  });

  it('surfaces ops by intent words', () => {
    expect(titlesFor('charcoal')).toContain('Ink Sketch (XDoG)');
    expect(titlesFor('non local means')).toContain('Denoise (Non-Local Means)');
    expect(titlesFor('perona malik')).toContain('Edge-Preserving Smooth (Anisotropic)');
    expect(titlesFor('pointillism')).toContain('Stipple (Weighted Voronoi)');
    expect(titlesFor('oil paint')).toContain('Painterly (Anisotropic Kuwahara)');
    expect(titlesFor('newspaper')).toContain('CMYK Halftone');
    expect(titlesFor('bump')).toContain('Normal Map');
    expect(titlesFor('cartoon')).toContain('Total Variation Denoise');
    expect(titlesFor('engraving')).toContain('Crosshatch Sketch');
    expect(titlesFor('salt pepper')).toContain('Median Filter');
    expect(titlesFor('retro')).toContain('Pixel Art');
  });

  it('surfaces the denoise family for "denoise"', () => {
    const titles = titlesFor('denoise');
    expect(titles).toContain('Denoise (Non-Local Means)');
    expect(titles).toContain('Total Variation Denoise');
    expect(titles).toContain('Median Filter');
    expect(titles).toContain('Edge-Preserving Smooth (Anisotropic)');
  });
});
