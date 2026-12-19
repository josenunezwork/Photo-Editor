import { LAYER_MASK_APPLY_LOCKED_REASON } from '@/lib/layer/layerMaskActions';
import { describe, expect, it } from 'vitest';

import { paletteDisabledReason, type PaletteDisabledReasonContext } from './paletteDisabledReason';
import { createRasterLayer, createGroupLayer, createTextContent, type Layer } from '@/model/Layer';

/**
 * `MenuBar.menuTreePin.json` pins the reasons the four pinned surfaces actually
 * produce. This file covers the rest of the dispatcher: the ladders that only
 * fire on a locked layer, a masked layer, or a text layer, and — more
 * importantly — the *order* the branches are tried in, which is the property a
 * re-sort or a de-duplication would quietly destroy while every rendered
 * surface stayed identical.
 */

const SELECTION = 'Make a selection first (M)';
const FALLBACK = 'Not available right now';

const EMPTY: PaletteDisabledReasonContext = {
  activeLayer: null,
  hasActiveGroup: false,
  hasDocument: false,
  hasRasterBelow: false,
  hasSelection: false,
  mergeDownReason: undefined,
};

function raster(overrides: Partial<Layer> = {}): Layer {
  return { ...createRasterLayer({ height: 8, name: 'Raster', width: 8 }), ...overrides };
}

function text(overrides: Partial<Layer> = {}): Layer {
  return raster({ text: createTextContent(8, 8), ...overrides });
}

function group(overrides: Partial<Layer> = {}): Layer {
  return { ...createGroupLayer({ height: 8, name: 'Group', width: 8 }), ...overrides };
}

/** A document open, one unlocked raster layer selected — the common live case. */
const LIVE: PaletteDisabledReasonContext = { ...EMPTY, activeLayer: raster(), hasDocument: true };

describe('paletteDisabledReason', () => {
  it('is pure: it neither reads nor writes anything outside its arguments', () => {
    const ctx: PaletteDisabledReasonContext = { ...LIVE, activeLayer: text({ locked: true }) };
    const snapshot = JSON.stringify(ctx);

    const first = paletteDisabledReason('Layer', 'Fit Text to Canvas', ctx);
    const second = paletteDisabledReason('Layer', 'Fit Text to Canvas', ctx);

    expect(second).toBe(first);
    expect(JSON.stringify(ctx)).toBe(snapshot);
  });

  it('names the history state rather than the document state', () => {
    expect(paletteDisabledReason('Edit', 'Undo', EMPTY)).toBe('Nothing to undo');
    expect(paletteDisabledReason('Edit', 'Undo Brush', EMPTY)).toBe('Nothing to undo');
    expect(paletteDisabledReason('Edit', 'Step Backward', EMPTY)).toBe('Nothing to undo');
    expect(paletteDisabledReason('Edit', 'Redo', EMPTY)).toBe('Nothing to redo');
    expect(paletteDisabledReason('Edit', 'Step Forward', EMPTY)).toBe('Nothing to redo');
    expect(paletteDisabledReason('Edit', 'Clear History', EMPTY)).toBe('No undo or redo history');
  });

  it('reports workspace commands as already-satisfied', () => {
    expect(paletteDisabledReason('Window', 'Reset Workspace', EMPTY)).toBe('Workspace already matches the default layout');
    expect(paletteDisabledReason('Window', 'Collapse All Panels', EMPTY)).toBe('All panels are already collapsed');
    expect(paletteDisabledReason('Window', 'Expand All Panels', EMPTY)).toBe('All panels are already expanded');
  });

  it('derives the focused-panel reason from the title itself', () => {
    // Only the leading verb is stripped; the trailing ' Panel' stays in the sentence.
    expect(paletteDisabledReason('Window', 'Focus Layers Panel', EMPTY)).toBe('Layers Panel is already focused');
    // The title must both start and end with the fixture to take this branch.
    expect(paletteDisabledReason('Window', 'Focus Layers Panel in Pro Workspace', EMPTY)).toBe(FALLBACK);
  });

  it('walks Cut Pixels from missing document to missing layer to wrong type to locked', () => {
    expect(paletteDisabledReason('Edit', 'Cut Pixels', EMPTY)).toBe('Open or create a document first');
    expect(paletteDisabledReason('Edit', 'Cut Pixels', { ...LIVE, activeLayer: null })).toBe('Select an unlocked raster layer first');
    expect(paletteDisabledReason('Edit', 'Cut Pixels', { ...LIVE, activeLayer: group() })).toBe('Select a raster layer first');
    expect(paletteDisabledReason('Edit', 'Cut Pixels', { ...LIVE, activeLayer: raster({ locked: true }) })).toBe('Unlock the active raster layer first');
    expect(paletteDisabledReason('Edit', 'Cut Pixels', LIVE)).toBe('Select an unlocked raster layer first');
  });

  it('gives Cut Pixels at a scale the same reasons as Cut Pixels', () => {
    const cases: PaletteDisabledReasonContext[] = [
      EMPTY,
      { ...LIVE, activeLayer: null },
      { ...LIVE, activeLayer: group() },
      { ...LIVE, activeLayer: raster({ locked: true }) },
    ];
    for (const ctx of cases) {
      for (const percent of [75, 50, 25]) {
        expect(paletteDisabledReason('Edit', 'Cut Pixels at ' + percent.toString() + '%', ctx))
          .toBe(paletteDisabledReason('Edit', 'Cut Pixels', ctx));
      }
    }
    expect(paletteDisabledReason('Edit', 'Cut Pixels at 50%', { ...LIVE, activeLayer: null })).toBe('Select an unlocked raster layer first');
    expect(paletteDisabledReason('Edit', 'Cut Pixels at 50%', { ...LIVE, activeLayer: raster({ locked: true }) }))
      .toBe('Unlock the active raster layer first');
  });

  it('asks for a layer for Free Transform and a document for Copy Composite', () => {
    expect(paletteDisabledReason('Edit', 'Free Transform', { ...LIVE, activeLayer: null })).toBe('Select a layer first');
    expect(paletteDisabledReason('Edit', 'Copy Composite', EMPTY)).toBe('Open or create a document first');
    expect(paletteDisabledReason('Edit', 'Copy Composite at 50%', EMPTY)).toBe('Open or create a document first');
  });

  it('names the actual Replace Contents predicate failure', () => {
    expect(paletteDisabledReason('File', 'Replace Contents', EMPTY))
      .toBe('Open or create a document before replacing contents');
    expect(paletteDisabledReason('File', 'Replace Contents', { ...LIVE, activeLayer: group() }))
      .toBe('Select a raster layer before replacing contents');
    expect(paletteDisabledReason('File', 'Replace Contents', { ...LIVE, activeLayer: raster({ locked: true }) }))
      .toBe('Unlock the active raster layer before replacing contents');
    expect(paletteDisabledReason('File', 'Replace Contents', LIVE))
      .toBe('Select an unlocked raster layer before replacing contents');
  });

  it('passes the merge-down reason through, with its own fallback', () => {
    expect(paletteDisabledReason('Layer', 'Merge Down', { ...LIVE, mergeDownReason: 'Bottom layer has nothing below it' }))
      .toBe('Bottom layer has nothing below it');
    expect(paletteDisabledReason('Layer', 'Merge Down', LIVE)).toBe('Select a non-group layer above another non-group layer');
  });

  it('distinguishes a missing group from a group already in the requested mode', () => {
    expect(paletteDisabledReason('Layer', 'Ungroup Layer', LIVE)).toBe('Select a group layer first');
    expect(paletteDisabledReason('Layer', 'Set Group Pass-through', LIVE)).toBe('Select a group layer first');
    expect(paletteDisabledReason('Layer', 'Set Group Pass-through', { ...LIVE, hasActiveGroup: true }))
      .toBe('Group already uses Pass-through');
    expect(paletteDisabledReason('Layer', 'Set Group Normal', { ...LIVE, hasActiveGroup: true }))
      .toBe('Group already uses Normal');
  });

  it('asks for an editable text layer before it asks for an unlock', () => {
    expect(paletteDisabledReason('Layer', 'Rasterize Text Layer', EMPTY)).toBe('Open or create a document first');
    expect(paletteDisabledReason('Layer', 'Rasterize Text Layer', { ...LIVE, activeLayer: null })).toBe('Select an editable text layer first');
    expect(paletteDisabledReason('Layer', 'Rasterize Text Layer', LIVE)).toBe('Select an editable text layer first');
    expect(paletteDisabledReason('Layer', 'Rasterize Text Layer', { ...LIVE, activeLayer: text({ locked: true }) }))
      .toBe('Unlock the active text layer first');
    expect(paletteDisabledReason('Layer', 'Rasterize Text Layer', { ...LIVE, activeLayer: text() }))
      .toBe('Select an unlocked text layer first');
  });

  it('requires a selection only for the text commands that consume one', () => {
    const onText: PaletteDisabledReasonContext = { ...LIVE, activeLayer: text() };

    expect(paletteDisabledReason('Layer', 'Copy Text CSS', LIVE)).toBe('Select an editable text layer first');
    expect(paletteDisabledReason('Layer', 'Copy Text CSS', onText)).toBe('Select an editable text layer first');
    expect(paletteDisabledReason('Layer', 'Text to Selection', onText)).toBe('Select an editable text layer first');
    expect(paletteDisabledReason('Layer', 'Subtract Text from Selection', onText)).toBe(SELECTION);
    expect(paletteDisabledReason('Layer', 'Intersect Text with Selection', onText)).toBe(SELECTION);
    expect(paletteDisabledReason('Layer', 'Intersect Text with Selection', { ...onText, hasSelection: true }))
      .toBe('Select an editable text layer first');
  });

  it('checks the text lock before the selection for the fit-text family', () => {
    expect(paletteDisabledReason('Layer', 'Fit Text to Selection', { ...LIVE, activeLayer: text({ locked: true }) }))
      .toBe('Unlock the active text layer first');
    expect(paletteDisabledReason('Layer', 'Fit Text to Selection', { ...LIVE, activeLayer: text() }))
      .toBe(SELECTION);
    expect(paletteDisabledReason('Layer', 'Center Text in Canvas', { ...LIVE, activeLayer: text() }))
      .toBe('Select an unlocked text layer first');
  });

  it('redirects the pixel fit/fill/crop family away from text layers, verb by verb', () => {
    const onText: PaletteDisabledReasonContext = { ...LIVE, activeLayer: text() };

    expect(paletteDisabledReason('Layer', 'Fit Layer to Canvas', { ...LIVE, activeLayer: group() })).toBe('Select a pixel layer first');
    expect(paletteDisabledReason('Layer', 'Fit Layer to Canvas', onText)).toBe('Use Fit Text commands for editable text');
    expect(paletteDisabledReason('Layer', 'Fill Layer to Canvas', onText)).toBe('Use pixel layers for fill commands');
    expect(paletteDisabledReason('Layer', 'Crop Layer to Canvas', onText)).toBe('Use pixel layers for crop commands');
    expect(paletteDisabledReason('Layer', 'Fit Layer to Canvas', { ...LIVE, activeLayer: raster({ locked: true }) }))
      .toBe('Unlock the active pixel layer first');
    expect(paletteDisabledReason('Layer', 'Crop Layer to Selection', LIVE)).toBe(SELECTION);
    expect(paletteDisabledReason('Layer', 'Crop Layer to Canvas', LIVE)).toBe('Select an unlocked pixel layer first');
  });

  it('orders the mask ladder: document, layer, then selection, then add-vs-use, then type and lock', () => {
    expect(paletteDisabledReason('Layer', 'Add Layer Mask', EMPTY)).toBe('Open or create a document first');
    expect(paletteDisabledReason('Layer', 'Add Layer Mask', { ...LIVE, activeLayer: null })).toBe('Select a layer first');
    expect(paletteDisabledReason('Layer', 'Add Mask from Selection', LIVE)).toBe(SELECTION);
    expect(paletteDisabledReason('Layer', 'Add Layer Mask', { ...LIVE, activeLayer: raster({ hasMask: true }) }))
      .toBe('Active layer already has a mask');
    expect(paletteDisabledReason('Layer', 'Delete Layer Mask', LIVE)).toBe('Add a layer mask first');
    expect(paletteDisabledReason('Layer', 'Apply Layer Mask', { ...LIVE, activeLayer: group({ hasMask: true }) }))
      .toBe('Select a raster layer with a mask first');
    expect(paletteDisabledReason('Layer', 'Apply Layer Mask', { ...LIVE, activeLayer: raster({ hasMask: true, locked: true }) }))
      .toBe(LAYER_MASK_APPLY_LOCKED_REASON);
    expect(paletteDisabledReason('Layer', 'Apply Layer Mask', { ...LIVE, activeLayer: raster({ hasMask: true }) }))
      .toBe('Select a raster layer with a mask first');
    expect(paletteDisabledReason('Layer', 'Delete Layer Mask', { ...LIVE, activeLayer: raster({ hasMask: true }) }))
      .toBe('Select a layer with a mask first');
  });

  it('treats the whole Filter menu, and every Auto command, as needing a document then a non-group layer', () => {
    expect(paletteDisabledReason('Filter', 'Gaussian Blur', EMPTY)).toBe('Open or create a document first');
    expect(paletteDisabledReason('Filter', 'Gaussian Blur', { ...LIVE, activeLayer: null })).toBe('Select a layer first');
    expect(paletteDisabledReason('Filter', 'Gaussian Blur', { ...LIVE, activeLayer: group() })).toBe('Select a non-group layer first');
    expect(paletteDisabledReason('Filter', 'Gaussian Blur', LIVE)).toBe('Select a raster layer first');
    expect(paletteDisabledReason('Colors', 'Auto White Balance', { ...LIVE, activeLayer: group() })).toBe('Select a non-group layer first');
  });

  it('sends the fill commands to the selection reason once the layer qualifies', () => {
    for (const title of ['Content-Aware Fill', 'Smooth Fill']) {
      expect(paletteDisabledReason('Edit', title, { ...LIVE, activeLayer: group() })).toBe('Select a raster layer first');
      expect(paletteDisabledReason('Edit', title, { ...LIVE, activeLayer: raster({ locked: true }) }))
        .toBe('Unlock the active raster layer first');
      expect(paletteDisabledReason('Edit', title, LIVE)).toBe(SELECTION);
    }
  });

  it('gates the raster-only operations on type, lock, and — for Match Color — a layer below', () => {
    expect(paletteDisabledReason('Image', 'Dehaze', { ...LIVE, activeLayer: group() })).toBe('Select a raster layer first');
    expect(paletteDisabledReason('Image', 'Adaptive Equalize (CLAHE)', { ...LIVE, activeLayer: raster({ locked: true }) }))
      .toBe('Unlock the active raster layer first');
    expect(paletteDisabledReason('Image', 'Match Color to Layer Below', LIVE)).toBe('No raster layer below to match color from');
    expect(paletteDisabledReason('Image', 'Match Color to Layer Below', { ...LIVE, hasRasterBelow: true }))
      .toBe('Select an unlocked raster layer first');
  });

  it('splits the selection-required commands on whether a document exists at all', () => {
    for (const title of ['Crop to Selection', 'Feather', 'Grow', 'Shrink', 'Border']) {
      expect(paletteDisabledReason('Select', title, EMPTY)).toBe('Open or create a document first');
      expect(paletteDisabledReason('Select', title, LIVE)).toBe('Make a selection first (M)');
      expect(paletteDisabledReason('Select', title, LIVE)).toBe(SELECTION);
    }
  });

  it('falls back per menu when no title branch matched', () => {
    expect(paletteDisabledReason('Layer', 'New Layer…', EMPTY)).toBe('Open or create a document first');
    expect(paletteDisabledReason('Layer', 'Add Text Layer', EMPTY)).toBe('Open or create a document first');
    expect(paletteDisabledReason('Layer', 'Show All Layers', EMPTY)).toBe('Open or create a document first');
    expect(paletteDisabledReason('Layer', 'Duplicate Layer', EMPTY)).toBe('Open or create a document first');
    expect(paletteDisabledReason('Layer', 'Duplicate Layer', { ...LIVE, activeLayer: null })).toBe('Select a layer first');
    expect(paletteDisabledReason('Layer', 'Duplicate Layer', LIVE)).toBe(FALLBACK);

    for (const menu of ['File', 'Image', 'Select', 'View']) {
      expect(paletteDisabledReason(menu, 'Anything At All', EMPTY)).toBe('Open or create a document first');
      expect(paletteDisabledReason(menu, 'Anything At All', LIVE)).toBe(FALLBACK);
    }

    expect(paletteDisabledReason('Edit', 'Anything At All', LIVE)).toBe(FALLBACK);
  });

  it('asks Image > Tone and Image > Color for a layer once a document is open', () => {
    const noLayer: PaletteDisabledReasonContext = { ...EMPTY, hasDocument: true };

    for (const title of ['Levels', 'Curves', 'Brightness-Contrast', 'Hue-Saturation', 'Color Balance', 'Split Toning']) {
      expect(paletteDisabledReason('Image', title, EMPTY)).toBe('Open or create a document first');
      expect(paletteDisabledReason('Image', title, noLayer)).toBe('Select a layer first');
      expect(paletteDisabledReason('Image', title, { ...noLayer, activeLayer: group() })).toBe('Select a non-group layer first');
    }

    // Auto Levels, two rows above in the same menu, already said this.
    expect(paletteDisabledReason('Image', 'Auto Levels', noLayer)).toBe('Select a layer first');
  });

  it('never names the old generic or first-run sentences', () => {
    const contexts: PaletteDisabledReasonContext[] = [EMPTY, LIVE, { ...EMPTY, hasDocument: true }, { ...LIVE, activeLayer: text() }];
    const titles = ['Free Transform', 'Cut Pixels at 50%', 'Copy Composite', 'Levels', 'Feather', 'Crop to Selection', 'Duplicate Layer',
      'Copy Text CSS', 'Fit Text to Selection', 'Fit Layer to Selection', 'Apply Layer Mask', 'Delete Layer Mask', 'Gaussian Blur', 'Dehaze'];
    for (const menu of ['File', 'Edit', 'Image', 'Layer', 'Select', 'View', 'Filter']) {
      for (const title of titles) {
        for (const ctx of contexts) {
          const reason = paletteDisabledReason(menu, title, ctx);
          expect(reason).not.toBe('Unavailable in the current document state');
          expect(reason).not.toMatch(/drag over the photo|colour/);
        }
      }
    }
  });

  it('keeps earlier branches winning over later ones', () => {
    // Each pair below would answer differently if the branches were reordered.
    // The Filter branch precedes the raster-operation table, so a locked raster
    // under Filter gets the Filter answer, not the unlock hint.
    expect(paletteDisabledReason('Filter', 'Dehaze', { ...LIVE, activeLayer: raster({ locked: true }) }))
      .toBe('Select a raster layer first');
    // The mask branch precedes the Layer fallback.
    expect(paletteDisabledReason('Layer', 'Add Layer Mask', LIVE)).toBe('Add a layer mask first');
    // The Cut Pixels branch precedes the Edit-menu default once a document is open.
    expect(paletteDisabledReason('Edit', 'Cut Pixels', { ...LIVE, activeLayer: null })).toBe('Select an unlocked raster layer first');
    expect(paletteDisabledReason('Edit', 'Cut Pixels', EMPTY)).toBe('Open or create a document first');
    // 'Crop to Selection' is selection-required, so it never reaches the Image fallback.
    expect(paletteDisabledReason('Image', 'Crop to Selection', LIVE)).toBe(SELECTION);
  });
});
