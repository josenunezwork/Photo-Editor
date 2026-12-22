import { describe, expect, it } from 'vitest';

import { commandAliasKeywords } from './commandAliases';
import { commandPaletteToolTitle, joinCommandKeywords } from './commandPaletteCore';
import { rankPaletteCommands, type PaletteCommand } from './commandPalette';

/** The composition the palette performs: curated aliases joined onto a command's base keywords. */
const mergeCommandKeywords = (title: string, base?: string) => joinCommandKeywords(base, commandAliasKeywords(title));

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
    expect(commandAliasKeywords('Hide Performance HUD')).toContain('benchmark');
    expect(commandAliasKeywords('Copy LLM Automation Prompt')).toContain('agent');
    expect(commandAliasKeywords('Copy LLM Automation Prompt')).toContain('bridge');
    expect(commandAliasKeywords('Toggle Scopes Panel')).toContain('waveform');
    expect(commandAliasKeywords('Toggle Navigator Panel')).toContain('minimap');
    expect(commandAliasKeywords('Compare Effects')).toContain('before after');
  });

  it('finds Brand Kits by what a kit holds', () => {
    for (const word of ['logo', 'fonts', 'colors', 'house style']) expect(commandAliasKeywords('Brand Kits'), word).toContain(word);
  });

  it('normalizes case and surrounding whitespace', () => {
    expect(commandAliasKeywords('Gaussian Blur')).toBeTruthy();
    expect(commandAliasKeywords('Image Size')).toBeTruthy();
    expect(commandAliasKeywords('  gaussian blur  ')).toBe(commandAliasKeywords('Gaussian Blur'));
    expect(commandAliasKeywords('IMAGE SIZE')).toBe(commandAliasKeywords('Image Size'));
  });

  it('returns undefined for titles without curated aliases', () => {
    expect(commandAliasKeywords('Totally Unknown Command')).toBeUndefined();
  });
});

describe('joined palette keywords', () => {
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

  it('carries canonical panel aliases into disclosure-specific visible titles', () => {
    const scopes = makeCommand(
      'Open Scopes Panel in Pro Workspace',
      'Window',
      mergeCommandKeywords(
        'Open Scopes Panel in Pro Workspace',
        commandAliasKeywords('Toggle Scopes Panel'),
      ),
    );
    const navigator = makeCommand(
      'Focus Navigator Panel in Pro Workspace',
      'Window',
      mergeCommandKeywords(
        'Focus Navigator Panel in Pro Workspace',
        commandAliasKeywords('Focus Navigator Panel'),
      ),
    );

    expect(rankPaletteCommands([scopes, navigator], 'waveform')[0]?.command.title).toBe(scopes.title);
    expect(rankPaletteCommands([scopes, navigator], 'minimap')[0]?.command.title).toBe(navigator.title);
  });

  it('returns undefined when neither base nor aliases apply', () => {
    expect(mergeCommandKeywords('Totally Unknown Command')).toBeUndefined();
  });
});

describe('alias-driven palette ranking', () => {
  const commands: PaletteCommand[] = [
    makeCommand('Image Size', 'Image', commandAliasKeywords('Image Size')),
    makeCommand('Canvas Size', 'Image', commandAliasKeywords('Canvas Size')),
    makeCommand('Auto Contrast', 'Image', commandAliasKeywords('Auto Contrast')),
    makeCommand('Crop to Selection', 'Image', commandAliasKeywords('Crop to Selection')),
    makeCommand('New', 'File', commandAliasKeywords('New')),
    makeCommand('Quick Export PNG', 'File', commandAliasKeywords('Quick Export PNG')),
    makeCommand('Export As', 'File', commandAliasKeywords('Export As')),
    makeCommand('Desaturate', 'Image', commandAliasKeywords('Desaturate')),
    makeCommand('Black & White', 'Image', commandAliasKeywords('Black & White')),
    makeCommand('Gaussian Blur', 'Filter', commandAliasKeywords('Gaussian Blur')),
    makeCommand('Unsharp Mask', 'Sharpen', commandAliasKeywords('Unsharp Mask')),
    makeCommand('Color Picker', 'Tools', mergeCommandKeywords('Color Picker', 'tool select')),
    makeCommand('Keyboard Shortcuts', 'Help', commandAliasKeywords('Keyboard Shortcuts')),
    makeCommand('Fit Selection', 'View', commandAliasKeywords('Fit Selection')),
    makeCommand('Fit Active Layer', 'View', commandAliasKeywords('Fit Active Layer')),
    makeCommand('Copy Navigator View Summary', 'View', commandAliasKeywords('Copy Navigator View Summary')),
    makeCommand('Show Performance HUD', 'View', commandAliasKeywords('Show Performance HUD')),
    makeCommand('Show Before and After', 'View', commandAliasKeywords('Compare Effects')),
    makeCommand('Use Essentials Workspace', 'View', commandAliasKeywords('Use Essentials Workspace')),
    makeCommand('Use Pro Workspace', 'View', commandAliasKeywords('Use Pro Workspace')),
    makeCommand('New Layer', 'Layer', commandAliasKeywords('New Layer')),
    makeCommand('New Group', 'Layer', commandAliasKeywords('New Group')),
    makeCommand('Try Sample', 'File', commandAliasKeywords('Try Sample')),
    makeCommand('Try Sample: Editable Type', 'File', commandAliasKeywords('Try Sample: Editable Type')),
    makeCommand('Try Sample: Live Stack', 'File', commandAliasKeywords('Try Sample: Live Stack')),
    makeCommand('Try Sample: Handoff', 'File', commandAliasKeywords('Try Sample: Handoff')),
    makeCommand('Add Text Layer', 'Layer', commandAliasKeywords('Add Text Layer')),
    makeCommand('Content-Aware Fill', 'Edit', commandAliasKeywords('Content-Aware Fill')),
    makeCommand('Lasso', 'Tools', commandAliasKeywords('Lasso')),
    makeCommand('New Curves Adjustment Layer', 'Layer', commandAliasKeywords('New Curves Adjustment Layer')),
    makeCommand('New Levels Adjustment Layer', 'Layer', commandAliasKeywords('New Levels Adjustment Layer')),
    makeCommand('Show Only This Layer', 'Layer', commandAliasKeywords('Show Only This Layer')),
    makeCommand('Reveal Selection', 'Layer', commandAliasKeywords('Reveal Selection')),
    makeCommand('Layer Bounds to Selection', 'Layer', commandAliasKeywords('Layer Bounds to Selection')),
    makeCommand('Add Layer Bounds to Selection', 'Layer', commandAliasKeywords('Add Layer Bounds to Selection')),
    makeCommand('Subtract Layer Bounds from Selection', 'Layer', commandAliasKeywords('Subtract Layer Bounds from Selection')),
    makeCommand('Intersect Layer Bounds with Selection', 'Layer', commandAliasKeywords('Intersect Layer Bounds with Selection')),
    makeCommand('Center Layer in Canvas', 'Layer', commandAliasKeywords('Center Layer in Canvas')),
    makeCommand('Center Layer in Selection', 'Layer', commandAliasKeywords('Center Layer in Selection')),
    makeCommand('Fit Layer to Canvas', 'Layer', commandAliasKeywords('Fit Layer to Canvas')),
    makeCommand('Fit Layer to Selection', 'Layer', commandAliasKeywords('Fit Layer to Selection')),
    makeCommand('Fill Layer to Canvas', 'Layer', commandAliasKeywords('Fill Layer to Canvas')),
    makeCommand('Fill Layer to Selection', 'Layer', commandAliasKeywords('Fill Layer to Selection')),
    makeCommand('Crop Layer to Canvas', 'Layer', commandAliasKeywords('Crop Layer to Canvas')),
    makeCommand('Crop Layer to Selection', 'Layer', commandAliasKeywords('Crop Layer to Selection')),
    makeCommand('Reset Layer Transform', 'Layer', commandAliasKeywords('Reset Layer Transform')),
    makeCommand('Rotate Layer 90° CCW', 'Layer', commandAliasKeywords('Rotate Layer 90° CCW')),
    makeCommand('Rotate Layer 90° CW', 'Layer', commandAliasKeywords('Rotate Layer 90° CW')),
    makeCommand('Flip Layer Horizontal', 'Layer', commandAliasKeywords('Flip Layer Horizontal')),
    makeCommand('Flip Layer Vertical', 'Layer', commandAliasKeywords('Flip Layer Vertical')),
    makeCommand('Align Layer Left', 'Layer', commandAliasKeywords('Align Layer Left')),
    makeCommand('Align Layer Horizontal Center', 'Layer', commandAliasKeywords('Align Layer Horizontal Center')),
    makeCommand('Align Layer Right', 'Layer', commandAliasKeywords('Align Layer Right')),
    makeCommand('Align Layer Top', 'Layer', commandAliasKeywords('Align Layer Top')),
    makeCommand('Align Layer Vertical Center', 'Layer', commandAliasKeywords('Align Layer Vertical Center')),
    makeCommand('Align Layer Bottom', 'Layer', commandAliasKeywords('Align Layer Bottom')),
    makeCommand('Align Layer to Selection Left', 'Layer', commandAliasKeywords('Align Layer to Selection Left')),
    makeCommand('Align Layer to Selection Horizontal Center', 'Layer', commandAliasKeywords('Align Layer to Selection Horizontal Center')),
    makeCommand('Align Layer to Selection Right', 'Layer', commandAliasKeywords('Align Layer to Selection Right')),
    makeCommand('Align Layer to Selection Top', 'Layer', commandAliasKeywords('Align Layer to Selection Top')),
    makeCommand('Align Layer to Selection Vertical Center', 'Layer', commandAliasKeywords('Align Layer to Selection Vertical Center')),
    makeCommand('Align Layer to Selection Bottom', 'Layer', commandAliasKeywords('Align Layer to Selection Bottom')),
    makeCommand('Snap Layer to Canvas Top Left', 'Layer', commandAliasKeywords('Snap Layer to Canvas Top Left')),
    makeCommand('Snap Layer to Canvas Center', 'Layer', commandAliasKeywords('Snap Layer to Canvas Center')),
    makeCommand('Snap Layer to Selection Bottom Right', 'Layer', commandAliasKeywords('Snap Layer to Selection Bottom Right')),
    makeCommand('Set Group Pass-through', 'Layer', commandAliasKeywords('Set Group Pass-through')),
    makeCommand('Set Group Normal', 'Layer', commandAliasKeywords('Set Group Normal')),
    makeCommand('Copy Text CSS', 'Layer', commandAliasKeywords('Copy Text CSS')),
    makeCommand('Copy Text Content', 'Layer', commandAliasKeywords('Copy Text Content')),
    makeCommand('Copy Text HTML', 'Layer', commandAliasKeywords('Copy Text HTML')),
    makeCommand('Copy Text HTML and CSS', 'Layer', commandAliasKeywords('Copy Text HTML and CSS')),
    makeCommand('Copy Text SVG', 'Layer', commandAliasKeywords('Copy Text SVG')),
    makeCommand('Copy Layer Position CSS', 'Layer', commandAliasKeywords('Copy Layer Position CSS')),
    makeCommand('Copy Layer Position HTML', 'Layer', commandAliasKeywords('Copy Layer Position HTML')),
    makeCommand('Copy Layer Position HTML and CSS', 'Layer', commandAliasKeywords('Copy Layer Position HTML and CSS')),
    makeCommand('Copy Layer Stack Summary', 'Layer', commandAliasKeywords('Copy Layer Stack Summary')),
    makeCommand('Merge Down', 'Layer', commandAliasKeywords('Merge Down')),
    makeCommand('Color Picker: Sample Foreground', 'Tool Options', commandAliasKeywords('Color Picker: Sample Foreground')),
    makeCommand('Color Picker: Sample Background', 'Tool Options', commandAliasKeywords('Color Picker: Sample Background')),
    makeCommand('Color Picker: Source Merged', 'Tool Options', commandAliasKeywords('Color Picker: Source Merged')),
    makeCommand('Color Picker: Source Layer', 'Tool Options', commandAliasKeywords('Color Picker: Source Layer')),
    makeCommand('Color Picker: Point Sample', 'Tool Options', commandAliasKeywords('Color Picker: Point Sample')),
    makeCommand('Color Picker: 3×3 Average', 'Tool Options', commandAliasKeywords('Color Picker: 3×3 Average')),
    makeCommand('Color Picker: 5×5 Average', 'Tool Options', commandAliasKeywords('Color Picker: 5×5 Average')),
    makeCommand('Crop', 'Tools', commandAliasKeywords('Crop')),
    makeCommand('Copy Last Picked Color', 'Edit', commandAliasKeywords('Copy Last Picked Color')),
    makeCommand('Save Last Picked Color', 'Edit', commandAliasKeywords('Save Last Picked Color')),
    makeCommand('Send Last Pick to Opposite Swatch', 'Edit', commandAliasKeywords('Send Last Pick to Opposite Swatch')),
    makeCommand('Copy Editor Handoff Pack', 'Edit', commandAliasKeywords('Copy Editor Handoff Pack')),
    makeCommand('Copy Document Status', 'Edit', commandAliasKeywords('Copy Document Status')),
    makeCommand('Copy History Summary', 'Edit', commandAliasKeywords('Copy History Summary')),
    makeCommand('Copy Active Layer Status', 'Edit', commandAliasKeywords('Copy Active Layer Status')),
    makeCommand('Copy Selection Status', 'Edit', commandAliasKeywords('Copy Selection Status')),
    makeCommand('Set Readable Foreground', 'Edit', commandAliasKeywords('Set Readable Foreground')),
    makeCommand('Set Readable Background', 'Edit', commandAliasKeywords('Set Readable Background')),
    makeCommand('Copy Contrast Summary', 'Edit', commandAliasKeywords('Copy Contrast Summary')),
    makeCommand('Copy Color CSS Tokens', 'Edit', commandAliasKeywords('Copy Color CSS Tokens')),
    makeCommand('Copy Foreground CSS Token', 'Edit', commandAliasKeywords('Copy Foreground CSS Token')),
    makeCommand('Copy Background CSS Token', 'Edit', commandAliasKeywords('Copy Background CSS Token')),
    makeCommand('Save Contrast Pair', 'Edit', commandAliasKeywords('Save Contrast Pair')),
    makeCommand('Paste Saved Palette', 'Edit', commandAliasKeywords('Paste Saved Palette')),
    makeCommand('Copy Saved Palette', 'Edit', commandAliasKeywords('Copy Saved Palette')),
    makeCommand('Copy Saved Palette CSS Tokens', 'Edit', commandAliasKeywords('Copy Saved Palette CSS Tokens')),
    makeCommand('Sort Saved Palette by Hue', 'Edit', commandAliasKeywords('Sort Saved Palette by Hue')),
    makeCommand('Copy Recent Colors', 'Edit', commandAliasKeywords('Copy Recent Colors')),
    makeCommand('Copy Recent Colors CSS Tokens', 'Edit', commandAliasKeywords('Copy Recent Colors CSS Tokens')),
    makeCommand('Save Recent Colors to Palette', 'Edit', commandAliasKeywords('Save Recent Colors to Palette')),
    makeCommand('Clear Recent Colors', 'Edit', commandAliasKeywords('Clear Recent Colors')),
    makeCommand('Focus Layers Panel', 'Window', commandAliasKeywords('Focus Layers Panel')),
    makeCommand('Focus Properties Panel', 'Window', commandAliasKeywords('Focus Properties Panel')),
    makeCommand('Focus Scopes Panel', 'Window', commandAliasKeywords('Focus Scopes Panel')),
    makeCommand('Focus Navigator Panel', 'Window', commandAliasKeywords('Focus Navigator Panel')),
    makeCommand('Copy Workspace Summary', 'Window', commandAliasKeywords('Copy Workspace Summary')),
    makeCommand('Reset Workspace', 'Window', commandAliasKeywords('Reset Workspace')),
  ];

  it('finds the comparison view from natural before/after language', () => {
    const result = rankPaletteCommands(commands, 'split preview')[0]?.command;

    expect(result?.title).toBe('Show Before and After');
  });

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

  it('surfaces common creative outcomes without requiring command vocabulary', () => {
    expect(titlesFor('brighten photo')[0]).toBe('Auto Contrast');
    expect(titlesFor('remove selected object')[0]).toBe('Content-Aware Fill');
    expect(titlesFor('remove selected object')).toContain('Lasso');
    expect(titlesFor('add headline')[0]).toBe('Add Text Layer');
    expect(titlesFor('export for web')[0]).toBe('Quick Export PNG');
    expect(titlesFor('crop photo')).toContain('Crop');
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

  it('surfaces Color Picker option commands by sampling intent', () => {
    expect(titlesFor('sample background')[0]).toBe('Color Picker: Sample Background');
    expect(titlesFor('picker merged')[0]).toBe('Color Picker: Source Merged');
    expect(titlesFor('active layer sample')[0]).toBe('Color Picker: Source Layer');
    expect(titlesFor('5x5 average')[0]).toBe('Color Picker: 5×5 Average');
  });

  it('surfaces last-picked color commands by sampled-color intent', () => {
    expect(titlesFor('copy sampled hex')[0]).toBe('Copy Last Picked Color');
    expect(titlesFor('save picked color')[0]).toBe('Save Last Picked Color');
    expect(titlesFor('send sample to background swatch')[0]).toBe('Send Last Pick to Opposite Swatch');
  });

  it('surfaces readable foreground by contrast accessibility intent', () => {
    expect(titlesFor('wcag contrast fix')[0]).toBe('Set Readable Foreground');
    expect(titlesFor('readable text color')[0]).toBe('Set Readable Foreground');
  });

  it('surfaces readable background by contrast accessibility intent', () => {
    expect(titlesFor('readable background color')[0]).toBe('Set Readable Background');
    expect(titlesFor('wcag background fix')[0]).toBe('Set Readable Background');
  });

  it('surfaces contrast copy by accessibility handoff intent', () => {
    expect(titlesFor('copy wcag contrast')[0]).toBe('Copy Contrast Summary');
    expect(titlesFor('ratio handoff')[0]).toBe('Copy Contrast Summary');
  });

  it('surfaces color CSS tokens by prototype handoff intent', () => {
    expect(titlesFor('css color tokens')[0]).toBe('Copy Color CSS Tokens');
    expect(titlesFor('theme handoff')[0]).toBe('Copy Color CSS Tokens');
    expect(titlesFor('copy fg css token')[0]).toBe('Copy Foreground CSS Token');
    expect(titlesFor('background variable')[0]).toBe('Copy Background CSS Token');
  });

  it('surfaces saving the contrast pair by palette intent', () => {
    expect(titlesFor('save wcag pair')[0]).toBe('Save Contrast Pair');
    expect(titlesFor('save palette contrast')[0]).toBe('Save Contrast Pair');
  });

  it('surfaces saved palette CSS tokens by design-token intent', () => {
    expect(titlesFor('saved palette css')[0]).toBe('Copy Saved Palette CSS Tokens');
    expect(titlesFor('swatches theme tokens')[0]).toBe('Copy Saved Palette CSS Tokens');
  });

  it('surfaces saved palette copy and sort commands by palette intent', () => {
    expect(titlesFor('paste saved palette')[0]).toBe('Paste Saved Palette');
    expect(titlesFor('paste palette css')[0]).toBe('Paste Saved Palette');
    expect(titlesFor('copy saved hex')[0]).toBe('Copy Saved Palette');
    expect(titlesFor('sort saved hue')[0]).toBe('Sort Saved Palette by Hue');
  });

  it('surfaces recent color commands by history and palette intent', () => {
    expect(titlesFor('copy recent hex')[0]).toBe('Copy Recent Colors');
    expect(titlesFor('recent css tokens')[0]).toBe('Copy Recent Colors CSS Tokens');
    expect(titlesFor('save recent palette')[0]).toBe('Save Recent Colors to Palette');
    expect(titlesFor('clear recent swatches')[0]).toBe('Clear Recent Colors');
  });

  it('surfaces document status copy by handoff intent', () => {
    expect(titlesFor('doc stats handoff')[0]).toBe('Copy Document Status');
    expect(titlesFor('copy document memory')[0]).toBe('Copy Document Status');
  });

  it('surfaces the editor handoff pack by review-summary intent', () => {
    expect(titlesFor('editor handoff pack')[0]).toBe('Copy Editor Handoff Pack');
    expect(titlesFor('review workspace document')[0]).toBe('Copy Editor Handoff Pack');
    expect(titlesFor('copy full status summary')[0]).toBe('Copy Editor Handoff Pack');
  });

  it('surfaces history summary copy by timeline handoff intent', () => {
    expect(titlesFor('history handoff')[0]).toBe('Copy History Summary');
    expect(titlesFor('undo timeline')[0]).toBe('Copy History Summary');
    expect(titlesFor('copy redo states')[0]).toBe('Copy History Summary');
  });

  it('surfaces active layer status copy by handoff intent', () => {
    expect(titlesFor('layer status handoff')[0]).toBe('Copy Active Layer Status');
    expect(titlesFor('copy layer state')[0]).toBe('Copy Active Layer Status');
    expect(rankPaletteCommands(commands, 'layer status handoff', 60, ['Edit:Copy Document Status'])[0].command.title).toBe('Copy Active Layer Status');
  });

  it('surfaces selection status copy by mask handoff intent', () => {
    expect(titlesFor('selection bounds handoff')[0]).toBe('Copy Selection Status');
    expect(titlesFor('copy selection coverage')[0]).toBe('Copy Selection Status');
  });

  it('surfaces Keyboard Shortcuts for "hotkeys"', () => {
    expect(titlesFor('hotkeys')).toContain('Keyboard Shortcuts');
  });

  it('surfaces view target-fit commands by selection and layer intent', () => {
    expect(titlesFor('zoom to selection')[0]).toBe('Fit Selection');
    expect(titlesFor('selection bounds view')[0]).toBe('Fit Selection');
    expect(titlesFor('zoom active layer')[0]).toBe('Fit Active Layer');
    expect(titlesFor('fit layer bounds')[0]).toBe('Fit Active Layer');
  });

  it('surfaces Navigator view summary copy by viewport handoff intent', () => {
    expect(titlesFor('navigator handoff')[0]).toBe('Copy Navigator View Summary');
    expect(titlesFor('copy viewport zoom')[0]).toBe('Copy Navigator View Summary');
    expect(titlesFor('visible range pan')[0]).toBe('Copy Navigator View Summary');
    expect(titlesFor('viewport coverage')[0]).toBe('Copy Navigator View Summary');
  });

  it('surfaces the Performance HUD by benchmark intent', () => {
    expect(titlesFor('run benchmark')[0]).toBe('Show Performance HUD');
    expect(titlesFor('fps overlay')[0]).toBe('Show Performance HUD');
  });

  it('surfaces layer creation commands for natural creation phrases', () => {
    expect(titlesFor('create raster layer')[0]).toBe('New Layer');
    expect(titlesFor('create group')[0]).toBe('New Group');
    expect(titlesFor('create text')[0]).toBe('Add Text Layer');
  });

  it('surfaces guided sample commands by demo workflow intent', () => {
    expect(titlesFor('layered sample showcase')[0]).toBe('Try Sample');
    expect(titlesFor('editable type demo')[0]).toBe('Try Sample: Editable Type');
    expect(titlesFor('live stack mask')[0]).toBe('Try Sample: Live Stack');
    expect(titlesFor('handoff css sample')[0]).toBe('Try Sample: Handoff');
  });

  it('surfaces adjustment-layer creation by workflow intent', () => {
    expect(titlesFor('create adjustment')).toContain('New Curves Adjustment Layer');
    expect(titlesFor('histogram adjustment')[0]).toBe('New Levels Adjustment Layer');
  });

  it('surfaces mask and visibility workflow phrases', () => {
    expect(titlesFor('mask selection')[0]).toBe('Reveal Selection');
    expect(titlesFor('solo layer')[0]).toBe('Show Only This Layer');
    expect(titlesFor('select layer bounds')[0]).toBe('Layer Bounds to Selection');
    expect(titlesFor('layer footprint ants')[0]).toBe('Layer Bounds to Selection');
    expect(titlesFor('add layer footprint')[0]).toBe('Add Layer Bounds to Selection');
    expect(titlesFor('subtract layer footprint')[0]).toBe('Subtract Layer Bounds from Selection');
    expect(titlesFor('intersect layer footprint')[0]).toBe('Intersect Layer Bounds with Selection');
  });

  it('surfaces layer alignment commands by canvas and selection intent', () => {
    expect(titlesFor('center layer canvas')[0]).toBe('Center Layer in Canvas');
    expect(titlesFor('center layer selection')[0]).toBe('Center Layer in Selection');
    expect(titlesFor('fit pixel layer canvas')[0]).toBe('Fit Layer to Canvas');
    expect(titlesFor('scale layer to selection bounds')[0]).toBe('Fit Layer to Selection');
    expect(titlesFor('cover pixel layer canvas')[0]).toBe('Fill Layer to Canvas');
    expect(titlesFor('fill layer selection crop')[0]).toBe('Fill Layer to Selection');
    expect(titlesFor('trim pixel layer canvas')[0]).toBe('Crop Layer to Canvas');
    expect(titlesFor('trim pixel layer selection')[0]).toBe('Crop Layer to Selection');
    expect(titlesFor('reset layer position')[0]).toBe('Reset Layer Transform');
    expect(titlesFor('clear layer rotation')[0]).toBe('Reset Layer Transform');
    expect(titlesFor('rotate layer clockwise')[0]).toBe('Rotate Layer 90° CW');
    expect(titlesFor('rotate layer counterclockwise')[0]).toBe('Rotate Layer 90° CCW');
    expect(titlesFor('mirror layer left right')[0]).toBe('Flip Layer Horizontal');
    expect(titlesFor('reflect layer top bottom')[0]).toBe('Flip Layer Vertical');
    expect(titlesFor('center layer canvas horizontal')[0]).toBe('Align Layer Horizontal Center');
    expect(titlesFor('align layer right edge')[0]).toBe('Align Layer Right');
    expect(titlesFor('align layer bottom')[0]).toBe('Align Layer Bottom');
    expect(titlesFor('center layer selection horizontal')[0]).toBe('Align Layer to Selection Horizontal Center');
    expect(titlesFor('align selection right')[0]).toBe('Align Layer to Selection Right');
    expect(titlesFor('align selection bottom edge')[0]).toBe('Align Layer to Selection Bottom');
    expect(titlesFor('pin layer canvas top left corner')[0]).toBe('Snap Layer to Canvas Top Left');
    expect(titlesFor('anchor layer canvas middle center')[0]).toBe('Snap Layer to Canvas Center');
    expect(titlesFor('pin layer selection bottom right')[0]).toBe('Snap Layer to Selection Bottom Right');
  });

  it('surfaces merge-down for flattening layer intent', () => {
    expect(titlesFor('combine layer below')[0]).toBe('Merge Down');
  });

  it('surfaces group compositing mode commands by mode intent', () => {
    expect(titlesFor('passthrough group')[0]).toBe('Set Group Pass-through');
    expect(titlesFor('isolated group mode')[0]).toBe('Set Group Normal');
  });

  it('surfaces text handoff copy commands from web export intent', () => {
    expect(titlesFor('copy plain text')[0]).toBe('Copy Text Content');
    expect(titlesFor('text content clipboard')[0]).toBe('Copy Text Content');
    expect(titlesFor('css handoff')[0]).toBe('Copy Text CSS');
    expect(titlesFor('markup export')).toContain('Copy Text HTML');
    expect(titlesFor('snippet embed')).toContain('Copy Text HTML and CSS');
    expect(titlesFor('vector type export')[0]).toBe('Copy Text SVG');
  });

  it('surfaces layer CSS handoff copy commands from geometry intent', () => {
    expect(titlesFor('layer css handoff')[0]).toBe('Copy Layer Position CSS');
    expect(titlesFor('position css')[0]).toBe('Copy Layer Position CSS');
    expect(titlesFor('absolute layer style export')[0]).toBe('Copy Layer Position CSS');
    expect(titlesFor('layer html handoff')[0]).toBe('Copy Layer Position HTML');
    expect(titlesFor('layer position snippet')).toContain('Copy Layer Position HTML and CSS');
    expect(titlesFor('geometry html css')[0]).toBe('Copy Layer Position HTML and CSS');
  });

  it('surfaces layer stack summary copy from hierarchy handoff intent', () => {
    expect(titlesFor('layer stack handoff')[0]).toBe('Copy Layer Stack Summary');
    expect(titlesFor('copy layer hierarchy')[0]).toBe('Copy Layer Stack Summary');
    expect(titlesFor('visible hidden locked layers')[0]).toBe('Copy Layer Stack Summary');
  });

  it('surfaces panel focus commands from dock workflow intent', () => {
    expect(titlesFor('dock layer stack')[0]).toBe('Focus Layers Panel');
    expect(titlesFor('dock text handoff')[0]).toBe('Focus Properties Panel');
    expect(titlesFor('vectorscope panel')[0]).toBe('Focus Scopes Panel');
    expect(titlesFor('overview preview panel')[0]).toBe('Focus Navigator Panel');
    expect(titlesFor('minimap panel')[0]).toBe('Focus Navigator Panel');
  });

  it('surfaces workspace summary copy from layout handoff intent', () => {
    expect(titlesFor('workspace handoff')[0]).toBe('Copy Workspace Summary');
    expect(titlesFor('copy panel layout')[0]).toBe('Copy Workspace Summary');
    expect(titlesFor('dock collapsed summary')[0]).toBe('Copy Workspace Summary');
    expect(titlesFor('focused panel handoff')[0]).toBe('Copy Workspace Summary');
    expect(titlesFor('reset drift handoff')[0]).toBe('Copy Workspace Summary');
  });

  it('surfaces workspace reset from dock-default cleanup intent', () => {
    expect(titlesFor('restore panel defaults')[0]).toBe('Reset Workspace');
    expect(titlesFor('collapse scopes navigator')[0]).toBe('Reset Workspace');
    expect(titlesFor('reset performance hud')[0]).toBe('Reset Workspace');
  });

  it('surfaces both workspace experiences from human intent', () => {
    expect(titlesFor('simple beginner mode')[0]).toBe('Use Essentials Workspace');
    expect(titlesFor('normal workspace')[0]).toBe('Use Essentials Workspace');
    expect(titlesFor('advanced expert mode')[0]).toBe('Use Pro Workspace');
    expect(titlesFor('full precision workspace')[0]).toBe('Use Pro Workspace');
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
    for (const t of ops) expect(commandAliasKeywords(t)?.trim(), `${t} has curated aliases`).toBeTruthy();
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

describe('vector command aliases', () => {
  it('routes pen and bezier vocabulary to both vector tools', () => {
    for (const title of ['Pen', 'Shape']) {
      const keywords = commandAliasKeywords(title);
      expect(keywords, title).toContain('bezier');
      expect(keywords, title).toContain('vector');
      expect(keywords, title).toContain('path');
    }

    expect(commandAliasKeywords('Shape')).toContain('rectangle');
    expect(commandAliasKeywords('Shape')).toContain('ellipse');
    expect(commandAliasKeywords('Shape')).toContain('polygon');
  });

  it('routes the vector layer commands to the same vocabulary', () => {
    expect(commandAliasKeywords('Rasterize Vector Layer')).toContain('vector');
    expect(commandAliasKeywords('Rasterize Vector Layer')).toContain('bake');
    expect(commandAliasKeywords('Vector Path to Selection')).toContain('bezier');
    expect(commandAliasKeywords('Vector Path to Selection')).toContain('selection');
  });
});

/**
 * Every command whose title joins two words with `&`, `/` or `-` is spoken with
 * "and", and no ranking arm could ever hear it: the keyword arm drops a command
 * the moment one query token matches nothing, and no token of "grayscale
 * greyscale monochrome…" spells a…n…d.
 *
 * The assertion is on the joined keywords, not on the raw table: the palette
 * is handed the JOINED value, and `joinCommandKeywords` de-duplicates by first
 * occurrence — so a phrase appended after an existing `black` or `hue` token
 * loses those words and leaves a bare "and" behind. Asserting the raw table
 * would pass while the shipped palette still found nothing.
 */
describe('spelled-out joiner phrases', () => {
  const JOINED_TITLES: ReadonlyArray<readonly [string, string]> = [
    ['Black & White', 'black and white'],
    ['Desaturate', 'black and white'],
    ['Brightness-Contrast', 'brightness and contrast'],
    ['Hue-Saturation', 'hue and saturation'],
    ['Pinch / Bulge', 'pinch and bulge'],
    ['Dodge / Burn', 'dodge and burn'],
    ['Blur / Sharpen', 'blur and sharpen'],
  ];

  it.each(JOINED_TITLES)('curates the spoken name of %s', (title, phrase) => {
    expect(commandAliasKeywords(title), title).toContain(phrase);
  });

  it.each(JOINED_TITLES)('keeps %s’s phrase contiguous after de-duplication', (title, phrase) => {
    expect(mergeCommandKeywords(title), title).toContain(phrase);
    expect(mergeCommandKeywords(title, 'tool select'), title).toContain(phrase);
  });
});

describe('whole-photo and brush blur requests', () => {
  const commands = ['Box Blur', 'Motion Blur', 'Gaussian Blur', 'Blur / Sharpen Brush'].map(title =>
    makeCommand(title, title.endsWith('Brush') ? 'Tools' : 'Filter', commandAliasKeywords(title)));

  it('prefers Gaussian Blur for blur regardless of registration order or recent brush use', () => {
    for (const corpus of [commands, [...commands].reverse()]) {
      const matches = rankPaletteCommands(corpus, 'blur', 60, ['Tools:Blur / Sharpen Brush']);
      expect(matches[0]?.command.title).toBe('Gaussian Blur');
      expect(matches.some(match => match.command.title === 'Blur / Sharpen Brush')).toBe(true);
    }
  });

  it.each(['blur brush', 'blur and sharpen', 'Blur / Sharpen Brush'])('keeps the brush first for explicit %s', query => {
    expect(rankPaletteCommands(commands, query)[0]?.command.title).toBe('Blur / Sharpen Brush');
  });

  it('names only the local blur tool as a brush', () => {
    expect(commandPaletteToolTitle('blurSharpen', 'Blur / Sharpen')).toBe('Blur / Sharpen Brush');
    expect(commandPaletteToolTitle('text', 'Text')).toBe('Text');
    expect(commandPaletteToolTitle('brush', 'Brush')).toBe('Brush');
  });
});


describe('mask requests follow the active layer', () => {
  const titles = ['Add Mask', 'Hide All', 'Reveal Selection', 'Hide Selection', 'Show Mask Alone', 'Invert Mask', 'Disable Layer Mask', 'Mask to Selection', 'Copy Mask to Layer', 'Paste Mask'];
  function commands(hasMask: boolean): PaletteCommand[] {
    return titles.map((title, index) => ({ ...makeCommand(title, 'Layer', commandAliasKeywords(title)),
      enabled: index < 4 ? !hasMask : hasMask }));
  }
  it('offers Add Mask first without a mask and View, Invert and Disable with one', () => {
    expect(rankPaletteCommands(commands(false), 'mask', 1)[0]?.command.title).toBe('Add Mask');
    expect(rankPaletteCommands(commands(true), 'mask', 3).map(match => match.command.title)).toEqual(['Show Mask Alone', 'Invert Mask', 'Disable Layer Mask']);
  });
  it.each([
    ['invert the mask', 'Invert Mask'], ['hide the mask', 'Disable Layer Mask'],
    ['turn the mask into a selection', 'Mask to Selection'], ['copy the mask to this layer', 'Copy Mask to Layer'],
  ])('routes %s to %s', (query, title) => {
    expect(rankPaletteCommands(commands(true), query, 1)[0]?.command.title).toBe(title);
  });
});

describe('plain menu labels stay searchable under the registered titles', () => {
  // The menu shows the plain words; the palette row keeps the registered title, so the plain words live in its keywords.
  it.each([
    ['Copy Editor Handoff Pack', 'copy full editor report'],
    ['Copy Automation Recipe Pack', 'copy recipes'],
    ['Copy LLM Automation Prompt', 'copy ai prompt'],
    ['Download Automation Recipe Pack', 'download recipes'],
    ['Retinex (MSRCR)', 'even out lighting'],
    ['Total Variation Denoise', 'flatten noise'],
  ])('%s carries "%s"', (title, words) => {
    expect(commandAliasKeywords(title)).toContain(words);
  });
});

describe('u-menuwords4 plain labels find the command under old and new words', () => {
  // Palette rows keep the registered title (Ask matches palette commands by title), so the menu's words are keywords.
  const rows: ReadonlyArray<readonly [title: string, group: string, plainWords: string, oldWords: string]> = [
    ['Median Filter', 'Image', 'remove specks', 'median'],
    ['Quantize Colors', 'Image', 'reduce colors', 'quantize'],
    ['Superpixel Mosaic', 'Image', 'cell mosaic', 'superpixel'],
    ['Adaptive Equalize (CLAHE)', 'Image', 'local contrast', 'clahe'],
    ['Try Sample: Handoff', 'File', 'text as code', 'handoff'],
  ];
  const commands: PaletteCommand[] = rows.map(([title, group]) => makeCommand(title, group, commandAliasKeywords(title)));

  it.each(rows)('%s carries its menu words', (title, _group, plainWords) => {
    expect(commandAliasKeywords(title)).toContain(plainWords);
  });

  it.each(rows)('%s is the first result for its new and old words', (title, _group, plainWords, oldWords) => {
    expect(rankPaletteCommands(commands, plainWords)[0]?.command.title, plainWords).toBe(title);
    expect(rankPaletteCommands(commands, oldWords)[0]?.command.title, oldWords).toBe(title);
  });
});

describe('shop-photo terms and plain menu labels resolve to their commands', () => {
  const catalog: PaletteCommand[] = [
    makeCommand('Export Image', 'File', commandAliasKeywords('Export Image')),
    makeCommand('Quick Export', 'File', commandAliasKeywords('Quick Export')),
    makeCommand('Open Folder in Tabs', 'File', commandAliasKeywords('Open Folder in Tabs')),
    makeCommand('Save Project File', 'File', commandAliasKeywords('Save Project')),
    makeCommand('Save a Copy as File', 'File', commandAliasKeywords('Save Project As')),
    makeCommand('Try Sample: Handoff', 'File', commandAliasKeywords('Try Sample: Handoff')),
    makeCommand('Preferences', 'Edit', commandAliasKeywords('Preferences')),
    makeCommand('Shadows-Highlights', 'Image', commandAliasKeywords('Shadows-Highlights')),
    makeCommand('Selective Color', 'Image', commandAliasKeywords('Selective Color')),
    makeCommand('Dehaze', 'Image', commandAliasKeywords('Dehaze')),
    makeCommand('Match Color to Reference', 'Image', commandAliasKeywords('Match Color to Reference')),
    makeCommand('Rotate 180°', 'Image', commandAliasKeywords('Rotate 180°')),
    makeCommand('Content-Aware Scale', 'Image', commandAliasKeywords('Content-Aware Scale')),
    makeCommand('Add Contact Shadow', 'Layer', commandAliasKeywords('Add Contact Shadow')),
    makeCommand('Rotate Layer 90° CCW', 'Layer', commandAliasKeywords('Rotate Layer 90° CCW')),
    makeCommand('Rotate Layer 90° CW', 'Layer', commandAliasKeywords('Rotate Layer 90° CW')),
    makeCommand('New Exposure Adjustment Layer', 'Layer', commandAliasKeywords('New Exposure Adjustment Layer')),
    makeCommand('New Hue-Saturation Adjustment Layer', 'Layer', commandAliasKeywords('New Hue-Saturation Adjustment Layer')),
    makeCommand('New White Balance Adjustment Layer', 'Layer', commandAliasKeywords('New White Balance Adjustment Layer')),
    makeCommand('Scanlines (CRT)', 'Filter', commandAliasKeywords('Scanlines (CRT)')),
    makeCommand('Replace Background', 'Select', commandAliasKeywords('Replace Background')),
    makeCommand('Subject', 'Select', commandAliasKeywords('Subject')),
    makeCommand('Background', 'Select', commandAliasKeywords('Background')),
    makeCommand('SAM 3.1 Object', 'Select', commandAliasKeywords('SAM 3.1 Object')),
    makeCommand('Refine Edge', 'Select', commandAliasKeywords('Refine Edge')),
    makeCommand('Luminosity', 'Select', commandAliasKeywords('Luminosity')),
    makeCommand('Toggle Quick Mask', 'Select', commandAliasKeywords('Toggle Quick Mask')),
    makeCommand('Zen Mode', 'View', commandAliasKeywords('Zen Mode')),
    makeCommand('Project Hub', 'Window', commandAliasKeywords('Project Hub')),
    makeCommand('Open Documents', 'Window', commandAliasKeywords('Open Documents')),
    makeCommand('Lasso', 'Tools', commandAliasKeywords('Lasso')),
    makeCommand('Magnetic Lasso', 'Tools', commandAliasKeywords('Magnetic Lasso')),
    makeCommand('Sponge', 'Tools', commandAliasKeywords('Sponge')),
    makeCommand('Smudge', 'Tools', commandAliasKeywords('Smudge')),
    makeCommand('Liquify', 'Tools', commandAliasKeywords('Liquify')),
    makeCommand('Direct Selection', 'Tools', commandAliasKeywords('Direct Selection')),
  ];

  it.each([
    ['white background', 'Replace Background'],
    ['remove background', 'Replace Background'],
    ['transparent background', 'Replace Background'],
    ['cutout', 'Replace Background'],
    ['backdrop', 'Replace Background'],
    ['drop shadow', 'Add Contact Shadow'],
    ['export pdf', 'Export Image'],
    ['export avif', 'Export Image'],
    ['export tiff', 'Export Image'],
    ['select object', 'SAM 3.1 Object'],
    ['crt scanlines', 'Scanlines (CRT)'],
    ['rotate layer 90° left', 'Rotate Layer 90° CCW'],
    ['rotate layer 90° right', 'Rotate Layer 90° CW'],
    ['Try Sample: Text as Code', 'Try Sample: Handoff'],
    ['lift shadows', 'Shadows-Highlights'],
    ['fringe', 'Refine Edge'],
    ['projects', 'Project Hub'],
    ['home', 'Project Hub'],
    ['accounts', 'Preferences'],
    ['api key', 'Preferences'],
    ['fullscreen', 'Zen Mode'],
    ['haze', 'Dehaze'],
    ['color match', 'Match Color to Reference'],
    ['seam carving', 'Content-Aware Scale'],
    ['half turn', 'Rotate 180°'],
    ['luma', 'Luminosity'],
    ['ruby overlay', 'Toggle Quick Mask'],
    ['save project as', 'Save a Copy as File'],
    ['gimpshop', 'Save Project File'],
    ['tabs switcher', 'Open Documents'],
    ['catalogue', 'Open Folder in Tabs'],
    ['last format', 'Quick Export'],
    ['bloat', 'Liquify'],
    ['bezier edit points', 'Direct Selection'],
    ['finger paint', 'Smudge'],
    ['color intensity', 'Sponge'],
  ] as const)('ranks %s to %s first', (query, expectedTitle) => {
    expect(rankPaletteCommands(catalog, query)[0]?.command.title, query).toBe(expectedTitle);
  });
});
