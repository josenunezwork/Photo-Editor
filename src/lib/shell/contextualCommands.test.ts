import { describe, expect, it, vi } from 'vitest';

import type { PaletteCommand } from '@/lib/command/commandPalette';
import type { Selection } from '@/model/Selection';

import {
  MAX_CONTEXTUAL_COMMANDS,
  resolveContextualCommands,
  selectionCoversWholeCanvas,
  type ContextualEditorContext,
} from './contextualCommands';

const cleanRasterContext: ContextualEditorContext = {
  activeLayerLocked: false,
  activeLayerType: 'raster',
  dirty: false,
  hasDocument: true,
  hasSelection: false,
  isFreshBlankCanvas: false,
};

function command(id: string, options: { enabled?: boolean; run?: PaletteCommand['run']; title?: string } = {}): PaletteCommand {
  return {
    enabled: options.enabled ?? true,
    group: 'Test',
    id,
    run: options.run ?? (() => undefined),
    title: options.title ?? id,
  };
}

function ids(context: ContextualEditorContext, commands: readonly PaletteCommand[]): string[] {
  return resolveContextualCommands(context, commands).map((suggestion) => suggestion.command.id);
}

describe('resolveContextualCommands', () => {
  it('offers deterministic starter actions when there is no document', () => {
    const run = vi.fn();
    const open = command('editor.file.open', { run });

    const suggestions = resolveContextualCommands(
      { ...cleanRasterContext, hasDocument: false },
      [
        command('editor.edit.paste-place-image'),
        command('editor.file.try-sample'),
        command('editor.file.new'),
        open,
        command('editor.image.auto-contrast'),
      ],
    );

    expect(suggestions.map((suggestion) => suggestion.command.id)).toEqual([
      'editor.file.open',
      'editor.file.new',
      'editor.file.try-sample',
    ]);
    expect(suggestions[0]?.command).toBe(open);
    expect(run).not.toHaveBeenCalled();
  });

  it('starts a document with layer, text, and placed-image outcomes when there is no active layer', () => {
    const commands = [
      command('editor.file.place-as-layer'),
      command('editor.layer.add-text-layer'),
      command('editor.layer.new-layer'),
    ];

    expect(ids({ ...cleanRasterContext, activeLayerType: null }, commands)).toEqual([
      'editor.layer.new-layer',
      'editor.layer.add-text-layer',
      'editor.file.place-as-layer',
    ]);
  });

  it('turns a fresh blank canvas into a creative launchpad instead of offering invisible photo corrections', () => {
    const suggestions = resolveContextualCommands(
      { ...cleanRasterContext, dirty: true, isFreshBlankCanvas: true },
      [
        command('editor.file.save-project'),
        command('preset:look:vivid'),
        command('editor.image.auto-contrast'),
        command('tool:bucket', { title: 'Bucket Fill' }),
        command('editor.file.place-as-layer', { title: 'Place as Layer' }),
        command('editor.layer.add-text-layer', { title: 'Add Text Layer' }),
      ],
    );

    expect(suggestions.map((suggestion) => suggestion.command.id)).toEqual([
      'editor.layer.add-text-layer',
      'editor.file.place-as-layer',
      'tool:bucket',
    ]);
    expect(suggestions.map((suggestion) => suggestion.rationale)).toEqual([
      'Start with editable type on the blank canvas.',
      'Add an image as a new layer.',
      'Choose the fill tool, then click the canvas to fill.',
    ]);
  });

  it('uses the same creation outcomes for a selected group instead of suggesting pixel edits', () => {
    const commands = [
      command('editor.image.auto-contrast'),
      command('editor.layer.new-layer'),
      command('editor.layer.add-text-layer'),
      command('editor.file.place-as-layer'),
    ];

    expect(ids({ ...cleanRasterContext, activeLayerType: 'group' }, commands)).toEqual([
      'editor.layer.new-layer',
      'editor.layer.add-text-layer',
      'editor.file.place-as-layer',
    ]);
  });

  it('unblocks a locked group before offering creation outcomes', () => {
    const commands = [
      command('editor.layer.new-layer'),
      command('editor.layer.duplicate-layer'),
      command('editor.layer.toggle-layer-lock', { title: 'Unlock Layer' }),
      command('editor.layer.add-text-layer'),
    ];

    expect(ids({
      ...cleanRasterContext,
      activeLayerLocked: true,
      activeLayerType: 'group',
    }, commands)).toEqual([
      'editor.layer.toggle-layer-lock',
      'editor.layer.duplicate-layer',
      'editor.layer.new-layer',
    ]);
  });

  it('unblocks a locked raster before offering non-destructive alternatives', () => {
    const commands = [
      command('editor.layer.new-layer'),
      command('editor.layer.duplicate-layer'),
      command('editor.layer.toggle-layer-lock', { title: 'Unlock Layer' }),
    ];

    const suggestions = resolveContextualCommands(
      { ...cleanRasterContext, activeLayerLocked: true },
      commands,
    );

    expect(suggestions.map((suggestion) => suggestion.command.id)).toEqual([
      'editor.layer.toggle-layer-lock',
      'editor.layer.duplicate-layer',
      'editor.layer.new-layer',
    ]);
    expect(suggestions[0]?.command.title).toBe('Unlock Layer');
    expect(suggestions[0]?.rationale).toBe('Unlock this layer before changing it.');
  });

  it('offers outcome-oriented, non-destructive edits for an unlocked raster', () => {
    const commands = [
      command('preset:look:vivid'),
      command('editor.layer.add-text-layer'),
      command('editor.image.auto-contrast'),
    ];

    expect(ids(cleanRasterContext, commands)).toEqual([
      'editor.image.auto-contrast',
      'preset:look:vivid',
      'editor.layer.add-text-layer',
    ]);
  });

  it('prioritizes masking, then removal and crop outcomes for a selection on an editable raster', () => {
    const commands = [
      command('editor.image.crop-to-selection'),
      command('editor.layer.add-mask-from-selection'),
      command('editor.edit.content-aware-fill'),
      command('editor.image.auto-contrast'),
    ];

    expect(ids({ ...cleanRasterContext, hasSelection: true }, commands)).toEqual([
      'editor.layer.add-mask-from-selection',
      'editor.edit.content-aware-fill',
      'editor.image.crop-to-selection',
    ]);
  });

  it('keeps locked-selection state in the unlock path', () => {
    const commands = [
      command('editor.edit.content-aware-fill'),
      command('editor.layer.toggle-layer-lock'),
      command('editor.layer.duplicate-layer'),
      command('editor.layer.new-layer'),
    ];

    expect(ids({
      ...cleanRasterContext,
      activeLayerLocked: true,
      hasSelection: true,
    }, commands)).toEqual([
      'editor.layer.toggle-layer-lock',
      'editor.layer.duplicate-layer',
      'editor.layer.new-layer',
    ]);
  });

  it('opens text properties before suggesting layout outcomes for editable text', () => {
    const commands = [
      command('editor.layer.copy-text-html-and-css'),
      command('editor.layer.center-text-in-canvas'),
      command('editor.layer.fit-text-to-canvas'),
      command('editor.window.focus-properties-panel', { title: 'Focus Adjust Panel' }),
    ];

    const suggestions = resolveContextualCommands(
      { ...cleanRasterContext, activeLayerType: 'text' },
      commands,
    );

    expect(suggestions.map((suggestion) => suggestion.command.id)).toEqual([
      'editor.window.focus-properties-panel',
      'editor.layer.fit-text-to-canvas',
      'editor.layer.center-text-in-canvas',
    ]);
    expect(suggestions[0]?.label).toBe('Edit Text');
    expect(suggestions[0]?.rationale).toBe('Edit the text, its font, and its color in the Adjust panel.');
  });

  it('falls through to layout and handoff when text properties are already focused', () => {
    const commands = [
      command('editor.window.focus-properties-panel', { enabled: false }),
      command('editor.layer.fit-text-to-canvas'),
      command('editor.layer.center-text-in-canvas'),
      command('editor.layer.copy-text-html-and-css'),
    ];

    expect(ids({ ...cleanRasterContext, activeLayerType: 'text' }, commands)).toEqual([
      'editor.layer.fit-text-to-canvas',
      'editor.layer.center-text-in-canvas',
      'editor.layer.copy-text-html-and-css',
    ]);
  });

  it('routes an adjustment layer to its live Inspector command', () => {
    const commands = [
      command('editor.layer.new-layer'),
      command('editor.layer.duplicate-layer'),
      command('editor.window.focus-properties-panel', { title: 'Focus Adjust Panel' }),
    ];

    expect(ids({ ...cleanRasterContext, activeLayerType: 'adjustment' }, commands)).toEqual([
      'editor.window.focus-properties-panel',
      'editor.layer.duplicate-layer',
      'editor.layer.new-layer',
    ]);
    expect(resolveContextualCommands(
      { ...cleanRasterContext, activeLayerType: 'adjustment' },
      commands,
    )[0]?.label).toBe('Edit Adjustment');
  });

  it('preserves two contextual edits and promotes Save Project into slot three when dirty', () => {
    const commands = [
      command('editor.file.save-project'),
      command('editor.layer.add-text-layer'),
      command('preset:look:vivid'),
      command('editor.image.auto-contrast'),
    ];

    expect(ids({ ...cleanRasterContext, dirty: true }, commands)).toEqual([
      'editor.image.auto-contrast',
      'preset:look:vivid',
      'editor.file.save-project',
    ]);
  });

  it('fills gaps with enabled fallback commands while ignoring missing and disabled candidates', () => {
    const commands = [
      command('editor.image.auto-contrast', { enabled: false }),
      command('editor.layer.add-text-layer', { enabled: false }),
      command('editor.file.export-as'),
      command('editor.file.quick-export-png'),
      command('editor.view.fit-on-screen'),
    ];

    expect(ids(cleanRasterContext, commands)).toEqual([
      'editor.file.export-as',
      'editor.file.quick-export-png',
      'editor.view.fit-on-screen',
    ]);
  });

  it('deduplicates stable ids, keeps canonical input objects, and caps results in policy order', () => {
    const autoContrast = command('editor.image.auto-contrast');
    const duplicateAutoContrast = command('editor.image.auto-contrast', { title: 'Duplicate identity' });
    const vivid = command('preset:look:vivid');
    const addText = command('editor.layer.add-text-layer');
    const exportAs = command('editor.file.export-as');
    const suggestions = resolveContextualCommands(cleanRasterContext, [
      exportAs,
      duplicateAutoContrast,
      autoContrast,
      addText,
      vivid,
    ]);

    expect(suggestions).toHaveLength(MAX_CONTEXTUAL_COMMANDS);
    expect(suggestions.map((suggestion) => suggestion.command.id)).toEqual([
      'editor.image.auto-contrast',
      'preset:look:vivid',
      'editor.layer.add-text-layer',
    ]);
    expect(suggestions[0]?.command).toBe(duplicateAutoContrast);
    expect(new Set(suggestions.map((suggestion) => suggestion.command.id)).size).toBe(suggestions.length);
  });

  it('matches by stable id only and never executes or mutates canonical commands', () => {
    const run = vi.fn();
    const misleadingTitle = command('unrelated-id', {
      run,
      title: 'Auto Contrast',
    });
    const autoContrast = Object.freeze(command('editor.image.auto-contrast', { run }));
    const commands = Object.freeze([misleadingTitle, autoContrast]);
    const context = Object.freeze({ ...cleanRasterContext });

    const suggestions = resolveContextualCommands(context, commands);

    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]?.command).toBe(autoContrast);
    expect(run).not.toHaveBeenCalled();
    expect(commands).toEqual([misleadingTitle, autoContrast]);
    expect(context).toEqual(cleanRasterContext);
  });
});

describe('MAGIC2 N1 — the strip reacts to the newest change', () => {
  const rasterCommands = [
    command('editor.image.auto-contrast'),
    command('preset:look:vivid'),
    command('editor.layer.add-text-layer'),
    command('editor.file.export-as'),
  ];

  it('does not offer Auto Contrast again while it is the newest change, and fills the slot with the next candidate', () => {
    expect(ids({ ...cleanRasterContext, newestChangeLabel: 'Auto Contrast' }, rasterCommands)).toEqual([
      'preset:look:vivid',
    ]);
  });

  it('offers Auto Contrast again once something else is the newest change, or nothing is', () => {
    expect(ids({ ...cleanRasterContext, newestChangeLabel: 'Brush' }, rasterCommands)[0]).toBe('editor.image.auto-contrast');
    expect(ids({ ...cleanRasterContext, newestChangeLabel: null }, rasterCommands)[0]).toBe('editor.image.auto-contrast');
    expect(ids(cleanRasterContext, rasterCommands)[0]).toBe('editor.image.auto-contrast');
  });

  it('does not offer the Vivid look again while applying it is the newest change', () => {
    const offered = ids({ ...cleanRasterContext, newestChangeLabel: 'Apply Vivid' }, rasterCommands);

    expect(offered).not.toContain('preset:look:vivid');
    expect(offered).toContain('editor.image.auto-contrast');
  });

  it('does not offer Content-Aware Fill when the selection covers the whole canvas', () => {
    const selectionCommands = [
      command('editor.edit.content-aware-fill'),
      command('editor.layer.add-mask-from-selection'),
      command('editor.image.crop-to-selection'),
      command('editor.layer.add-text-layer'),
    ];
    const selected = { ...cleanRasterContext, hasSelection: true };

    expect(ids({ ...selected, selectionCoversCanvas: true }, selectionCommands)).toEqual([
      'editor.layer.add-mask-from-selection',
      'editor.image.crop-to-selection',
      'editor.layer.add-text-layer',
    ]);
    expect(ids({ ...selected, selectionCoversCanvas: false }, selectionCommands)).toContain('editor.edit.content-aware-fill');
  });

  it('carries a preview only on the suggestions that can be auditioned', () => {
    const suggestions = resolveContextualCommands(cleanRasterContext, rasterCommands);

    expect(suggestions.map((suggestion) => suggestion.preview ?? null)).toEqual([
      { kind: 'auto-contrast' },
      { kind: 'look', presetId: 'vivid' },
      null,
    ]);
  });
});

describe('next steps after a change', () => {
  const commands = [
    'editor.image.auto-contrast', 'editor.image.auto-color', 'editor.image.auto-white-balance',
    'preset:look:vivid', 'editor.layer.fit-text-to-canvas', 'editor.layer.center-text-in-canvas',
    'editor.file.export-as', 'editor.layer.add-text-layer', 'editor.select.feather',
    'editor.layer.add-mask-from-selection', 'editor.edit.content-aware-fill',
  ].map((id) => command(id));

  it.each([
    ['Auto Contrast', ['editor.image.auto-color', 'editor.image.auto-white-balance', 'preset:look:vivid']],
    ['Auto Color', ['editor.image.auto-contrast', 'editor.image.auto-white-balance', 'preset:look:vivid']],
    ['Auto White Balance', ['editor.image.auto-contrast', 'editor.image.auto-color', 'preset:look:vivid']],
    ['Auto Levels', ['editor.image.auto-contrast', 'editor.image.auto-color', 'editor.image.auto-white-balance']],
    ['Apply Vivid', ['editor.image.auto-contrast', 'editor.image.auto-color', 'editor.image.auto-white-balance']],
    ['Apply Dramatic', ['editor.image.auto-contrast', 'editor.image.auto-color', 'editor.image.auto-white-balance']],
  ])('offers neighboring corrections after %s without repeating it or adding strength controls', (label, expected) => {
    expect(ids({ ...cleanRasterContext, dirty: true, newestChangeLabel: label as string }, commands)).toEqual(expected);
  });

  it.each(['Crop', 'Crop to Selection'])('offers only export after %s, leaving the other seat for Ask', (newestChangeLabel) => {
    expect(ids({ ...cleanRasterContext, newestChangeLabel, dirty: true }, commands)).toEqual(['editor.file.export-as']);
  });

  it('keeps document export available after cropping a locked layer', () => {
    expect(ids({ ...cleanRasterContext, activeLayerLocked: true, newestChangeLabel: 'Crop' }, commands))
      .toEqual(['editor.file.export-as']);
    expect(ids({ ...cleanRasterContext, activeLayerLocked: true, newestChangeLabel: 'Auto Contrast' }, commands))
      .not.toContain('editor.image.auto-color');
  });

  it.each(['constructor', 'toString', '__proto__'])('treats %s as an unrelated history label', (newestChangeLabel) => {
    expect(ids({ ...cleanRasterContext, newestChangeLabel }, commands)).toEqual(ids(cleanRasterContext, commands));
  });

  it('offers fit and center after adding text, but never offers text actions on a raster', () => {
    expect(ids({ ...cleanRasterContext, newestChangeLabel: 'Add text layer', activeLayerType: 'text' }, commands))
      .toEqual(['editor.layer.fit-text-to-canvas', 'editor.layer.center-text-in-canvas']);
    expect(ids({ ...cleanRasterContext, newestChangeLabel: 'Add text layer' }, commands))
      .not.toContain('editor.layer.fit-text-to-canvas');
  });

  it('prioritizes selection masking and feathering over a previous correction', () => {
    expect(ids({ ...cleanRasterContext, hasSelection: true, newestChangeLabel: 'Auto Contrast' }, commands))
      .toEqual(['editor.layer.add-mask-from-selection', 'editor.select.feather', 'editor.edit.content-aware-fill']);
    expect(ids(cleanRasterContext, commands)).not.toContain('editor.select.feather');
  });

  it('uses feather when the mask command is disabled and never fills text, groups, or locked pixels', () => {
    const selectionCommands = commands.map((entry) => entry.id === 'editor.layer.add-mask-from-selection'
      ? { ...entry, enabled: false } : entry);
    for (const activeLayerType of ['text', 'group', null] as const) {
      const offered = ids({ ...cleanRasterContext, activeLayerType, hasSelection: true }, selectionCommands);
      expect(offered[0]).toBe('editor.select.feather');
      expect(offered).not.toContain('editor.edit.content-aware-fill');
    }
    expect(ids({ ...cleanRasterContext, activeLayerLocked: true, hasSelection: true }, selectionCommands))
      .not.toContain('editor.edit.content-aware-fill');
  });

  it('keeps missing or disabled follow-ups out and does not replace them with unrelated work', () => {
    expect(ids({ ...cleanRasterContext, newestChangeLabel: 'Crop' }, [command('editor.file.export-as', { enabled: false }), ...commands.slice(0, 3)]))
      .toEqual([]);
    expect(ids({ ...cleanRasterContext, newestChangeLabel: 'Crop' }, commands)).toEqual(['editor.file.export-as']);
  });

  it('keeps an empty document and a fresh canvas on creation steps, even after a correction label', () => {
    const creation = ['editor.layer.add-text-layer', 'editor.file.place-as-layer', 'editor.layer.new-layer', 'tool:bucket'].map((id) => command(id));
    expect(ids({ ...cleanRasterContext, dirty: true, activeLayerType: null }, [...commands, ...creation, command('editor.file.save-project')]))
      .toEqual(['editor.layer.new-layer', 'editor.layer.add-text-layer', 'editor.file.place-as-layer']);
    expect(ids({ ...cleanRasterContext, isFreshBlankCanvas: true, hasSelection: true }, creation.concat(command('editor.image.auto-contrast'))))
      .not.toContain('editor.image.auto-contrast');
    expect(ids({ ...cleanRasterContext, isFreshBlankCanvas: true, newestChangeLabel: 'Auto Contrast' }, [...commands, ...creation]))
      .toEqual(['editor.layer.add-text-layer', 'editor.file.place-as-layer', 'tool:bucket']);
  });
});

describe('selectionCoversWholeCanvas', () => {
  function selection(width: number, height: number, values: readonly number[], bounds: Selection['bounds']): Selection {
    return { bounds, data: Float32Array.from(values), feather: 0, height, id: 'selection', width };
  }

  it('is true only when every pixel is selected past the fill edge', () => {
    expect(selectionCoversWholeCanvas(selection(2, 2, [1, 1, 1, 1], { h: 2, w: 2, x: 0, y: 0 }))).toBe(true);
    expect(selectionCoversWholeCanvas(selection(2, 2, [1, 1, 1, 0.5], { h: 2, w: 2, x: 0, y: 0 }))).toBe(false);
    expect(selectionCoversWholeCanvas(selection(2, 2, [0, 1, 1, 1], { h: 2, w: 2, x: 0, y: 0 }))).toBe(false);
  });

  it('is false for bounds short of the canvas, no bounds, or no selection', () => {
    expect(selectionCoversWholeCanvas(selection(2, 2, [1, 1, 1, 1], { h: 2, w: 1, x: 0, y: 0 }))).toBe(false);
    expect(selectionCoversWholeCanvas(selection(2, 2, [1, 1, 1, 1], { h: 2, w: 2, x: 1, y: 0 }))).toBe(false);
    expect(selectionCoversWholeCanvas(selection(2, 2, [1, 1, 1, 1], null))).toBe(false);
    expect(selectionCoversWholeCanvas(null)).toBe(false);
    expect(selectionCoversWholeCanvas(selection(2, 2, [1, 1], { h: 2, w: 2, x: 0, y: 0 }))).toBe(false);
  });
});
