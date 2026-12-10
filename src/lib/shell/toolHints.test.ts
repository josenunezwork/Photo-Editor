import { transformGeometryCopy } from './transformGeometryCopy';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { TOOL_IDS, toolsInFamily } from '@/model/toolRegistry';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { vectorPathToSelectionDisabledReason } from '@/lib/shell/propertiesPanelState';
import {
  DIRECT_SELECT_LAYER_REQUIRED_HINT,
  GRADIENT_TARGET_REQUIRED_HINT,
  HEAL_TOOL_HINT,
  QUICK_MASK_PAINT_HINT,
  QUICK_MASK_REFUSAL_HINT,
  QUICK_MASK_REFUSED_TOOL_IDS,
  WAND_TOOL_HINT,
  askAreaHintText,
  toolHintStatusMeta,
  toolHintText,
  toolTooltipMeta,
  type ToolHintContext,
} from './toolHints';

const rasterContext: ToolHintContext = {
  activeLayer: { locked: false, type: 'raster' },
  editingMask: false,
  hasDocument: true,
  hasSelection: false,
};

describe('toolHintText', () => {
  it('prompts opening or creating a document when the editor is empty', () => {
    expect(toolHintText('brush', { ...rasterContext, activeLayer: null, hasDocument: false })).toBe(
      'Open, paste, or create a document to start editing.',
    );
  });

  it('guides paint tools toward unlocked raster targets', () => {
    expect(toolHintText('brush', { ...rasterContext, activeLayer: { locked: true, type: 'raster' } })).toBe(
      'Select an unlocked raster layer to paint.',
    );
    const maskHint = toolHintText('eraser', { ...rasterContext, editingMask: true });
    expect(maskHint).toContain('paint mask');
    expect(maskHint).toContain('Shift-click');
    expect(maskHint).toContain('Escape');
    expect(maskHint).toContain(SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp);
  });

  it('states that transform release commits and Undo remains available', () => {
    expect(toolHintText('transform', rasterContext)).toContain('release applies, Undo reverts');
  });

  // Escape is the only exit from a half-drawn boundary and every surface that
  // described the gesture stopped at Backspace and Enter.
  it('tells a magnetic lasso user the way out of a half-drawn trace', () => {
    expect(toolHintText('magneticLasso', rasterContext)).toBe(
      'Click to drop anchors that snap to edges; Backspace removes the last, Enter closes, Esc cancels.',
    );
    expect(toolHintText('magneticLasso', rasterContext)).toContain('Esc cancels');
  });

  // A marquee drag is not Esc-cancellable, so its hint must not promise it.
  it('leaves the generic selection hint free of an Esc claim', () => {
    expect(toolHintText('marquee', rasterContext)).not.toContain('Esc');
    expect(toolHintText('wand', rasterContext)).not.toContain('Esc');
  });

  it('describes Wand hover and click in both the tooltip and status hint', () => {
    expect(toolTooltipMeta('wand', rasterContext).hint).toBe(WAND_TOOL_HINT);
    expect(WAND_TOOL_HINT).toMatch(/Hover to preview.*Click to select/);
    expect(toolHintStatusMeta('wand', { ...rasterContext, hasSelection: true }).label)
      .toBe(WAND_TOOL_HINT + ' ' + SHORTCUTS.selectNone + ' clears the current selection.');
  });

  it('explains clone source setup before painting', () => {
    expect(toolHintText('clone', rasterContext)).toBe('Alt-click or Set source pins the clone source, then drag to paint pixels.');
  });

  it('keeps Gradient honest when its active layer cannot receive pixels', () => {
    expect(toolHintText('gradient', { ...rasterContext, activeLayer: null })).toBe(GRADIENT_TARGET_REQUIRED_HINT);
    expect(toolHintText('gradient', { ...rasterContext, activeLayer: { locked: true, type: 'raster' } })).toBe(GRADIENT_TARGET_REQUIRED_HINT);
  });

  it('refuses Healing Brush while editing a mask', () => {
    expect(toolHintText('heal', { ...rasterContext, editingMask: true })).toBe('Select an unlocked raster layer to heal.');
  });

  it('describes continuous healing and automatic Spot Heal', () => {
    expect(toolHintText('heal', rasterContext)).toBe(HEAL_TOOL_HINT);
    expect(HEAL_TOOL_HINT).toContain('Drag');
    expect(HEAL_TOOL_HINT).toContain('Spot Heal');
  });

  it('guides effect brushes to raster-layer pixels', () => {
    expect(toolHintText('dodgeBurn', rasterContext)).toBe('Drag over layer pixels to apply the effect; [/] changes brush size.');
    expect(toolHintText('smudge', { ...rasterContext, editingMask: true })).toBe('Select unlocked raster-layer pixels to use this brush.');
  });

  it('summarizes move and transform gestures for editable raster layers', () => {
    expect(toolHintText('move', rasterContext)).toBe('Drag the layer, or use Arrows to nudge and Shift+Arrows for 10 px.');
    expect(toolHintText('transform', rasterContext)).toBe(transformGeometryCopy.scaleHint);
  });

  it('adds a clear-selection hint when a selection exists', () => {
    expect(toolHintText('marquee', { ...rasterContext, hasSelection: true })).toBe(
      'Drag to define the selection; use the options bar for New/Add/Subtract/Intersect. Cmd+D clears the current selection.',
    );
  });

  // `ToolHintLayer.type` is a LayerType, and a text or shape layer is
  // `type: 'raster'` with a sidecar — so the hint promised the anchor gesture on
  // every layer in the document, while pointer-down, the arrow nudge and the
  // canvas overlay all refused in silence.
  it('states Direct Selection’s precondition instead of promising its gesture', () => {
    expect(toolHintText('directSelect', rasterContext)).toBe(DIRECT_SELECT_LAYER_REQUIRED_HINT);
    expect(toolHintText('directSelect', { ...rasterContext, activeLayer: null })).toBe(DIRECT_SELECT_LAYER_REQUIRED_HINT);
  });

  it('describes the anchor gesture once a vector layer is active', () => {
    const hint = toolHintText('directSelect', { ...rasterContext, activeLayer: { locked: false, type: 'raster', vector: true } });

    expect(hint).toContain('Alt-drag');
    expect(hint).toContain('Arrows');
    expect(hint).not.toBe(DIRECT_SELECT_LAYER_REQUIRED_HINT);
  });

  // The sentence belongs to the Inspector's vector gates; this pins that the
  // copy here is the same one rather than a second wording of it.
  it('reuses the shipped vector precondition sentence', () => {
    expect(DIRECT_SELECT_LAYER_REQUIRED_HINT).toBe(vectorPathToSelectionDisabledReason(null));
  });

  it('covers navigation tools with visible viewport behavior', () => {
    const zoomHint = toolHintText('zoom', rasterContext);
    expect(zoomHint).toContain('Alt-click');
    expect(zoomHint).toContain('Shift-drag');
    expect(zoomHint).toContain('without changing the selection');
    expect(zoomHint).toContain('Escape');
    expect(zoomHint).toContain('keyboard zoom');
    expect(toolHintText('hand', rasterContext)).toBe('Drag to pan the canvas; Space temporarily pans from most tools.');
  });
});

// Quick mask changes what a stroke means and removes the marching ants that
// normally say "here is your selection". The Hint was still describing pixels.
describe('toolHintText in quick mask', () => {
  const quickMaskContext: ToolHintContext = { ...rasterContext, quickMaskActive: true };

  it('says the rerouted stroke writes the selection mask and names the way out', () => {
    for (const tool of ['brush', 'pencil', 'eraser'] as const) {
      expect(toolHintText(tool, quickMaskContext), tool).toBe(QUICK_MASK_PAINT_HINT);
      expect(toolHintText(tool, quickMaskContext), tool).not.toContain('paint pixels');
    }

    expect(QUICK_MASK_PAINT_HINT).toContain(SHORTCUTS.quickMask);
  });

  // A rerouted stroke writes the mask, not a layer, so it needs no unlocked
  // raster layer — quick mask outranks the per-tool layer guards.
  it('reroutes even when no layer could be painted', () => {
    expect(toolHintText('brush', { ...quickMaskContext, activeLayer: null })).toBe(QUICK_MASK_PAINT_HINT);
    expect(toolHintText('brush', { ...quickMaskContext, activeLayer: { locked: true, type: 'raster' } })).toBe(QUICK_MASK_PAINT_HINT);
  });

  it('gives every paused tool the same sentence the refusal toast uses', () => {
    for (const tool of ['bucket', 'gradient', 'clone', 'heal', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'liquify'] as const) {
      expect(QUICK_MASK_REFUSED_TOOL_IDS.has(tool), tool).toBe(true);
      expect(toolHintText(tool, quickMaskContext), tool).toBe(QUICK_MASK_REFUSAL_HINT);
    }

    expect(QUICK_MASK_REFUSED_TOOL_IDS.size).toBe(9);
    expect(QUICK_MASK_REFUSAL_HINT).toContain(SHORTCUTS.quickMask);
  });

  // This set is a copy: a pure hint module cannot import the canvas hook that
  // enforces the refusal without dragging the whole interaction layer into the
  // editor chrome. A copy the canvas can silently outgrow would hand a paused
  // tool the ordinary hint and no explanation, so the copy is pinned to the
  // source of truth rather than trusted.
  it('reads the refused set from the registry, and the canvas declares none of its own', () => {
    // Both consumers now derive from the `quick-mask-paused` family, so the pair cannot
    // drift. What CAN regress is someone reintroducing a hand-written list beside one of
    // them, which is what this asserts against — the source text, because a second literal
    // typechecks perfectly well.
    expect([...QUICK_MASK_REFUSED_TOOL_IDS].sort()).toEqual([...toolsInFamily('quick-mask-paused')].sort());

    const canvasSource = readFileSync(
      fileURLToPath(new URL('../../ui/canvas/hooks/useCanvasInteraction.ts', import.meta.url)),
      'utf8',
    );

    expect(canvasSource).toContain("toolsInFamily('quick-mask-paused')");
    expect(
      /const QUICK_MASK_REFUSED_TOOLS[^=]*=\s*new Set\(\[/.exec(canvasSource),
      'the canvas declared its own quick-mask list again; read the registry family instead',
    ).toBeNull();
  });

  // "Recipe" is a defined automation term (docs/GLOSSARY.md): a saved, replayable
  // procedure. A gradient drag is none of those, so the word sent a first-hour
  // reader looking for something the editor does not have here.
  it('never borrows the automation word "recipe" for a tool gesture', () => {
    const source = readFileSync(fileURLToPath(new URL('./toolHints.ts', import.meta.url)), 'utf8');
    const literals = source.match(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) ?? [];

    expect(literals.filter((literal) => /recipe/i.test(literal))).toEqual([]);
  });

  it('leaves the tools quick mask does not touch alone', () => {
    for (const tool of ['marquee', 'move', 'crop', 'text', 'pen', 'shape', 'picker', 'zoom', 'hand'] as const) {
      expect(toolHintText(tool, quickMaskContext), tool).toBe(toolHintText(tool, rasterContext));
    }
  });

  // `toolHintText` also feeds every tool-rail tooltip, so the default-false path
  // has to be byte-identical or vectorToolWiring.test.ts's no-generic-hint
  // assertion and every pinned tooltip move underneath it.
  it('changes nothing at all when the flag is absent or false', () => {
    for (const tool of TOOL_IDS) {
      const withoutFlag = toolHintText(tool, rasterContext);

      expect(toolHintText(tool, { ...rasterContext, quickMaskActive: false }), tool).toBe(withoutFlag);
      expect(toolHintText(tool, { ...rasterContext, quickMaskActive: undefined }), tool).toBe(withoutFlag);
    }
  });

  it('still asks for a document before describing the mode', () => {
    expect(toolHintText('brush', { ...quickMaskContext, hasDocument: false })).toBe(
      'Open, paste, or create a document to start editing.',
    );
  });
});

describe('toolTooltipMeta', () => {
  it('combines canonical labels, shortcuts, accessible copy, and contextual hints', () => {
    expect(toolTooltipMeta('clone', rasterContext)).toEqual({
      ariaLabel: 'Clone tool, shortcut S',
      hint: 'Alt-click or Set source pins the clone source, then drag to paint pixels.',
      label: 'Clone',
      shortcut: 'S',
    });
  });

  it('updates toolbar guidance from the current edit context', () => {
    expect(toolTooltipMeta('brush', { ...rasterContext, activeLayer: { locked: true, type: 'raster' } })).toMatchObject({
      hint: 'Select an unlocked raster layer to paint.',
    });
  });
});

describe('toolHintStatusMeta', () => {
  it('packages the active tool hint for truncated status-bar display', () => {
    expect(toolHintStatusMeta('marquee', { ...rasterContext, hasSelection: true })).toEqual({
      ariaLabel: 'Tool hint: Drag to define the selection; use the options bar for New/Add/Subtract/Intersect. Cmd+D clears the current selection.',
      label: 'Drag to define the selection; use the options bar for New/Add/Subtract/Intersect. Cmd+D clears the current selection.',
      tooltip: 'Drag to define the selection; use the options bar for New/Add/Subtract/Intersect. Cmd+D clears the current selection.',
    });
  });
});

it('describes the explicit distort mode', () => {
  expect(toolHintText('transform', { activeLayer: { type: 'raster', locked: false }, editingMask: false, hasDocument: true, hasSelection: false, transformMode: 'distort' })).toBe(transformGeometryCopy.distortHint);
});

describe('toolHintText while Ask marks the photo', () => {
  const POINT_HINT = 'Click an object or the background to mark it for Ask · Esc to cancel';
  const BRUSH_HINT = 'Drag to mark an area for Ask · Esc when done';
  const BRUSH_REFINE_HINT_MAC = 'Drag to add to the area for Ask · hold ⌥ and drag to take away · Esc when done';
  const DOWNLOAD_HINT = 'Getting the object finder ready for Ask (one time)…';
  const FINDING_HINT = 'Finding the object you clicked for Ask…';
  // The contexts that send other tools down their own branches; an armed Ask
  // mode outranks every one of them, because the canvas gives Ask the gesture.
  const contexts: Array<[string, ToolHintContext]> = [
    ['raster', rasterContext],
    ['no layer', { ...rasterContext, activeLayer: null }],
    ['locked', { ...rasterContext, activeLayer: { locked: true, type: 'raster' } }],
    ['mask', { ...rasterContext, editingMask: true }],
    ['selection', { ...rasterContext, hasSelection: true }],
    ['quick mask', { ...rasterContext, quickMaskActive: true }],
    ['press refused', { ...rasterContext, pressRefusal: () => 'Refused here' }],
  ];

  it('says what a click does in Point for every active tool', () => {
    for (const tool of TOOL_IDS) {
      for (const [name, context] of contexts) {
        expect(toolHintText(tool, { ...context, askAreaToolMode: 'point' }), tool + ' / ' + name).toBe(POINT_HINT);
      }
    }
  });

  it('says what a drag does in Brush for every active tool', () => {
    for (const tool of TOOL_IDS) {
      for (const [name, context] of contexts) {
        expect(toolHintText(tool, { ...context, askAreaToolMode: 'brush' }), tool + ' / ' + name).toBe(BRUSH_HINT);
      }
    }
  });

  it('offers the take-away drag only once an area is marked, spelled per platform', () => {
    expect(askAreaHintText('brush', { hasMark: false }, 'MacIntel')).toBe(BRUSH_HINT);
    expect(askAreaHintText('brush', { hasMark: true }, 'MacIntel')).toBe(BRUSH_REFINE_HINT_MAC);
    expect(askAreaHintText('brush', { hasMark: true }, 'Win32')).toBe('Drag to add to the area for Ask · hold Alt and drag to take away · Esc when done');
    expect(askAreaHintText('brush', { hasMark: true }, 'Linux x86_64')).toContain('hold Alt and drag');
    expect(askAreaHintText('point', { hasMark: true }, 'MacIntel')).toBe(POINT_HINT);
    expect(toolHintText('move', { ...rasterContext, askAreaToolMode: 'brush', askAreaHasMark: true })).toBe(askAreaHintText('brush', { hasMark: true }));
  });

  it('claims a download only while one runs, and says finding while a Point click is looked up', () => {
    expect(toolHintText('move', { ...rasterContext, askAreaToolMode: 'point', askAreaFinder: 'downloading' })).toBe(DOWNLOAD_HINT);
    expect(toolHintText('brush', { ...rasterContext, askAreaToolMode: 'brush', askAreaFinder: 'downloading' })).toBe(DOWNLOAD_HINT);
    expect(toolHintText('move', { ...rasterContext, askAreaToolMode: 'point', askAreaFinder: 'finding' })).toBe(FINDING_HINT);
    expect(toolHintText('move', { ...rasterContext, askAreaToolMode: 'point', askAreaFinder: 'finding' })).not.toContain('ready');
    expect(toolHintText('move', { ...rasterContext, askAreaToolMode: 'point', askAreaFinder: 'ready' })).toBe(POINT_HINT);
  });

  it('changes nothing when Ask is idle or absent, whatever the finder does', () => {
    for (const tool of TOOL_IDS) {
      for (const [name, context] of contexts) {
        const withoutAsk = toolHintText(tool, context);

        expect(toolHintText(tool, { ...context, askAreaToolMode: 'idle' }), tool + ' / ' + name).toBe(withoutAsk);
        expect(toolHintText(tool, { ...context, askAreaToolMode: undefined }), tool + ' / ' + name).toBe(withoutAsk);
        expect(toolHintText(tool, { ...context, askAreaToolMode: 'idle', askAreaFinder: 'downloading', askAreaHasMark: true }), tool + ' / ' + name).toBe(withoutAsk);
      }
    }
  });

  it('still asks for a document first', () => {
    expect(toolHintText('move', { ...rasterContext, hasDocument: false, askAreaToolMode: 'point' })).toBe(
      'Open, paste, or create a document to start editing.',
    );
  });

  it('feeds the status bar and tooltip packages', () => {
    expect(toolHintStatusMeta('move', { ...rasterContext, askAreaToolMode: 'point' })).toEqual({
      ariaLabel: 'Tool hint: ' + POINT_HINT,
      label: POINT_HINT,
      tooltip: POINT_HINT,
    });
    expect(toolTooltipMeta('move', { ...rasterContext, askAreaToolMode: 'brush' })).toMatchObject({ hint: BRUSH_HINT, label: 'Move' });
  });
});
