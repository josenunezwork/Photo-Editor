import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { TOOL_IDS, toolsInFamily } from '@/model/toolRegistry';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { vectorPathToSelectionDisabledReason } from '@/lib/shell/propertiesPanelState';
import {
  DIRECT_SELECT_LAYER_REQUIRED_HINT,
  GRADIENT_TARGET_REQUIRED_HINT,
  QUICK_MASK_PAINT_HINT,
  QUICK_MASK_REFUSAL_HINT,
  QUICK_MASK_REFUSED_TOOL_IDS,
  WAND_TOOL_HINT,
  askAreaHintText,
  healToolHint,
  maskHintState,
  transformToolHint,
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
      'Select an unlocked pixel layer to paint.',
    );
    const maskHint = toolHintText('eraser', { ...rasterContext, editingMask: true });
    expect(maskHint).toContain('Drag to hide;');
    expect(maskHint).toContain('Shift-click');
    expect(maskHint).toContain('Esc resets it');
    expect(maskHint).toContain(SHORTCUTS.brushSizeDown + '/' + SHORTCUTS.brushSizeUp);
  });

  it('says what each colour does to a mask, turned round for an inverted mask, and that a mask is off', () => {
    const mask: ToolHintContext = { ...rasterContext, editingMask: true };
    expect(toolHintText('brush', mask)).toMatch(/^Black hides, white reveals, X swaps;/);
    expect(toolHintText('pencil', { ...mask, maskState: 'inverted' })).toMatch(/^Black reveals, white hides, X swaps;/);
    expect(toolHintText('eraser', { ...mask, maskState: 'inverted' })).toMatch(/^Drag to reveal;/);
    expect(toolHintText('brush', { ...mask, maskState: 'off' })).toBe('This mask is off: strokes change it, but show only once you enable it.');
    expect(toolHintText('brush', { ...rasterContext, maskState: 'off' })).toContain('Drag to paint pixels');
    const adjustment: ToolHintContext = { ...mask, activeLayer: { locked: false, type: 'adjustment' } };
    expect(toolHintText('brush', adjustment)).toMatch(/^Black hides/);
    expect(toolHintText('gradient', adjustment)).toMatch(/^Drag from where/);
    expect(toolHintText('brush', { ...adjustment, editingMask: false })).toBe('Select an unlocked pixel layer to paint.');
    expect(maskHintState(null)).toBeUndefined();
    expect(maskHintState({ maskEnabled: true })).toBeUndefined();
    expect(maskHintState({ maskEnabled: true, maskProperties: { inverted: true } })).toBe('inverted');
    expect(maskHintState({ maskEnabled: false, maskProperties: { inverted: true } })).toBe('off');
  });

  it('states that transform release commits and Undo remains available', () => {
    expect(toolHintText('transform', rasterContext)).toContain('release applies, Undo reverts');
  });

  // Escape is the only exit from a half-drawn boundary and every surface that
  // described the gesture stopped at Backspace and Enter.
  it('tells a magnetic lasso user the way out of a half-drawn trace', () => {
    expect(toolHintText('magneticLasso', rasterContext)).toBe(
      'Click edge-snapping anchors; Backspace undoes one, Enter closes, Esc cancels.',
    );
    expect(toolHintText('magneticLasso', rasterContext)).toContain('Esc cancels');
  });

  it('names the keys that shape an outline while nothing is selected, and Esc for every drag', () => {
    expect(toolHintText('marquee', rasterContext, 'MacIntel')).toBe(
      'Drag to select, Esc cancels; Shift keeps sides equal, Option centers, Space moves it.',
    );
    expect(toolHintText('marquee', rasterContext, 'Win32')).toContain('Alt centers');
    expect(toolHintText('marquee', { ...rasterContext, marqueeStyle: 'fixed-size' })).toBe(
      'Click to place a selection of the set size, or drag to position it; Esc cancels.',
    );
    expect(toolHintText('lasso', { ...rasterContext, lassoMode: 'freehand' })).toBe(
      'Drag around an area, Esc cancels; Space moves the outline.',
    );
    expect(toolHintText('lasso', { ...rasterContext, lassoMode: 'ring-assist' })).toBe(
      'Circle an object to find its edge; Esc cancels.',
    );
    // A wand press is one click, not a drag Esc could cancel.
    expect(toolHintText('wand', rasterContext)).not.toContain('Esc');
  });

  it('names the combine keys and the way to deselect once there is a selection, for every selection tool', () => {
    const selected: ToolHintContext = { ...rasterContext, hasSelection: true };
    const ending = 'Shift adds, Option subtracts. ' + shortcutGlyphLabel(SHORTCUTS.selectNone) + ' deselects.';
    expect(toolHintText('marquee', selected, 'MacIntel')).toBe('Drag to select, or drag inside to move; ' + ending);
    expect(toolHintText('lasso', selected, 'MacIntel')).toBe('Drag to select, or drag inside to move; ' + ending);
    expect(toolHintText('marquee', { ...selected, selectionMode: 'subtract' }, 'MacIntel')).toBe('Drag to select; ' + ending);
    expect(toolHintText('marquee', { ...selected, marqueeStyle: 'fixed-size' }, 'MacIntel')).toBe('Click to place the set size; ' + ending);
    expect(toolHintText('wand', selected, 'MacIntel')).toBe('Click to select similar pixels; ' + ending);
    expect(toolHintText('lasso', { ...selected, lassoMode: 'polygon' }, 'MacIntel')).toBe(
      'Click points, Enter closes; start with Shift to add, Option to subtract. ' + shortcutGlyphLabel(SHORTCUTS.selectNone) + ' deselects.',
    );
    expect(toolHintText('magneticLasso', selected, 'MacIntel')).toBe(
      'Click along an edge, Enter closes; start with Shift to add, Option to subtract. ' + shortcutGlyphLabel(SHORTCUTS.selectNone) + ' deselects.',
    );
  });

  it('describes the Quick Selection brush, before and after there is a selection', () => {
    expect(toolHintText('quickSelect', rasterContext)).toBe('Paint over something to select it up to its edges, Esc cancels; [/] changes size.');
    expect(toolHintText('quickSelect', { ...rasterContext, hasSelection: true }, 'Win32')).toContain('Alt subtracts');
  });

  it('gives Transform Selection the hint while its box is open, whatever the tool', () => {
    const open = { ...rasterContext, hasSelection: true, transformingSelection: true };
    expect(toolHintText('brush', open)).toContain('Enter applies, Esc cancels.');
    expect(toolHintText('marquee', open)).toBe(toolHintText('brush', open));
  });

  it('describes click, close, undo, and cancel keys for polygon lasso', () => {
    expect(toolHintText('lasso', { ...rasterContext, lassoMode: 'polygon' })).toBe(
      'Click points; Shift snaps to 45°, Backspace undoes one, Enter or double-click closes, Esc cancels.',
    );
  });

  it('describes Wand hover and click in both the tooltip and status hint', () => {
    expect(toolTooltipMeta('wand', rasterContext).hint).toBe(WAND_TOOL_HINT);
    expect(WAND_TOOL_HINT).toMatch(/^Click to select similar pixels; hover to preview/);
  });

  it('explains clone source setup before painting', () => {
    expect(toolHintText('clone', rasterContext)).toBe('Option-click or Set source first, then drag to paint pixels.');
  });

  it('keeps Gradient honest when its active layer cannot receive pixels', () => {
    expect(toolHintText('gradient', { ...rasterContext, activeLayer: null })).toBe(GRADIENT_TARGET_REQUIRED_HINT);
    expect(toolHintText('gradient', { ...rasterContext, activeLayer: { locked: true, type: 'raster' } })).toBe(GRADIENT_TARGET_REQUIRED_HINT);
  });

  it('tells Gradient users that Shift snaps to 45°', () => {
    expect(toolHintText('gradient', rasterContext)).toBe('Drag from where it should start to where it should end, then adjust its handles; Shift snaps to 45°.');
  });

  it('refuses Healing Brush while editing a mask', () => {
    expect(toolHintText('heal', { ...rasterContext, editingMask: true })).toBe('Select an unlocked pixel layer to heal.');
  });

  it('describes continuous healing and automatic Spot Heal', () => {
    expect(toolHintText('heal', rasterContext)).toBe(healToolHint());
    expect(healToolHint('MacIntel')).toBe('Click a speck to remove it, or drag along a scratch; Option-click picks a source instead.');
    expect(healToolHint('Win32')).toContain('Alt-click picks a source');
  });

  it('asks Sampled healing and Clone for a source first, then describes the stroke', () => {
    const sampled = { ...rasterContext, healSampled: true };
    expect(toolHintText('heal', sampled, 'Win32')).toBe('Alt-click or Set source picks clean texture to copy, then drag over the mark.');
    expect(toolHintText('heal', { ...sampled, retouchSourceSet: true }, 'Win32')).toBe('Drag to heal, Shift-click for a line; Alt-click picks a new source.');
    // Spot Healing ignores a source left over from Clone.
    expect(toolHintText('heal', { ...rasterContext, retouchSourceSet: true })).toBe(healToolHint());
    expect(toolHintText('clone', { ...rasterContext, retouchSourceSet: true }, 'Win32')).toBe('Drag to clone, Shift-click for a line; Alt-click picks a new source.');
  });

  it('says the Eraser erases, not paints', () => {
    expect(toolHintText('eraser', rasterContext)).toBe('Drag to erase to transparent; Shift-click erases a line, Esc resets it; [/] changes size.');
    expect(toolHintText('eraser', { ...rasterContext, editingMask: true })).toContain('Drag to hide;');
  });

  it('says which color Bucket Fill pours', () => {
    expect(toolHintText('bucket', rasterContext)).toBe('Click to fill similar pixels with the foreground color.');
  });

  it('guides effect brushes to raster-layer pixels', () => {
    expect(toolHintText('dodgeBurn', rasterContext)).toBe('Drag to lighten or darken, Shift-click for a line; [/] changes size.');
    expect(toolHintText('sponge', rasterContext)).toBe('Drag to add or remove color, Shift-click for a line; [/] changes size.');
    expect(toolHintText('blurSharpen', rasterContext)).toBe('Drag to blur or sharpen (Option swaps them), Shift-click for a line; [/] changes size.');
    expect(toolHintText('smudge', rasterContext)).toBe('Drag to smear color, Shift-click for a line; [/] changes size.');
    expect(toolHintText('smudge', { ...rasterContext, editingMask: true })).toBe('Select an unlocked pixel layer to use this brush.');
  });

  it('tells Liquify how to cancel, reverse and resize, with the platform\'s key name', () => {
    expect(toolHintText('liquify', rasterContext, 'Win32')).toBe('Drag to warp, Esc cancels; Alt reverses Grow, Shrink and Twirl; [/] changes size.');
    expect(toolHintText('liquify', rasterContext, 'MacIntel')).toContain('Option reverses');
  });

  it('keeps the text tool hint to one clause', () => {
    expect(toolHintText('text', rasterContext)).toBe('Click to add text, or drag a box for it. Click existing text to edit it.');
  });

  it('summarizes move and transform gestures for editable raster layers', () => {
    expect(toolHintText('move', rasterContext)).toBe('Drag, or nudge with arrows (Shift: 10 px).');
    expect(toolHintText('transform', rasterContext)).toBe(transformToolHint('scale'));
    expect(toolHintText('transform', { ...rasterContext, transformRotating: true })).toBe('Drag around the layer to turn it; Shift snaps to 15°; release applies, Esc cancels.');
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

    expect(hint).toContain('Option-drag');
    expect(hint).toContain('Arrows');
    expect(hint).not.toBe(DIRECT_SELECT_LAYER_REQUIRED_HINT);
  });

  // The sentence belongs to the Inspector's vector gates; this pins that the
  // copy here is the same one rather than a second wording of it.
  it('reuses the shipped vector precondition sentence', () => {
    expect(DIRECT_SELECT_LAYER_REQUIRED_HINT).toBe(vectorPathToSelectionDisabledReason(null) + '.');
  });

  it('covers navigation tools with visible viewport behavior', () => {
    expect(toolHintText('zoom', rasterContext, 'MacIntel')).toBe('Click to zoom in, Option-click out, drag to frame; double-click the Zoom tool for 100%.');
    expect(toolHintText('zoom', rasterContext, 'Win32')).toBe('Click to zoom in, Alt-click out, drag to frame; double-click the Zoom tool for 100%.');
    expect(toolHintText('hand', rasterContext)).toBe('Drag to pan; Space pans from most tools; double-click the Hand tool to fit.');
  });
});

// Quick mask changes what a stroke means and removes the marching ants that
// normally say "here is your selection". The Hint was still describing pixels.
// The status hint is one line capped at 640 px; a paragraph-long hint cut off
// mid-sentence at 1280 px. Every idle hint stays short, uses one name for Esc,
// spells the modifier for the platform and drops touch-only clauses.
describe('idle hints fit the status line', () => {
  const idleContexts: Array<[string, ToolHintContext]> = [
    ['raster', rasterContext],
    ['selection', { ...rasterContext, hasSelection: true }],
    ['mask', { ...rasterContext, editingMask: true }],
    ['inverted mask', { ...rasterContext, editingMask: true, maskState: 'inverted' }],
    ['mask off', { ...rasterContext, editingMask: true, maskState: 'off' }],
    ['vector', { ...rasterContext, activeLayer: { locked: false, type: 'raster', vector: true } }],
    ['transform selection', { ...rasterContext, hasSelection: true, transformingSelection: true }],
    ['distort', { ...rasterContext, transformMode: 'distort' }],
    ['fixed-size marquee', { ...rasterContext, marqueeStyle: 'fixed-size' }],
    ['fixed-size marquee with selection', { ...rasterContext, marqueeStyle: 'fixed-size', hasSelection: true }],
    ['polygon lasso', { ...rasterContext, lassoMode: 'polygon' }],
    ['polygon lasso with selection', { ...rasterContext, lassoMode: 'polygon', hasSelection: true }],
  ];
  const platforms = ['MacIntel', 'Win32'] as const;

  it('keeps every idle hint for every tool at 100 characters or fewer', () => {
    let checked = 0;
    for (const platform of platforms) {
      for (const tool of TOOL_IDS) {
        for (const [name, context] of idleContexts) {
          const hint = toolHintText(tool, context, platform);
          const label = tool + ' / ' + name + ' / ' + platform + ': ' + hint;

          expect(hint.length, label).toBeLessThanOrEqual(100);
          expect(hint, label).toMatch(/[^.]\.$|\)\.$|%\.$/);
          expect(hint, label).not.toMatch(/\.\.$/);
          expect(hint, label).not.toMatch(/Shift = |raster layer|options bar/);
          expect(hint, label).not.toMatch(/Escape/);
          expect(hint, label).not.toMatch(/Pinch/i);
          expect(hint, label).not.toMatch(platform === 'MacIntel' ? /\bAlt\b/ : /\bOption\b/);
          checked += 1;
        }
      }
    }
    expect(checked).toBe(platforms.length * TOOL_IDS.length * idleContexts.length);
  });

  it('names the modifier Option on a Mac and Alt elsewhere', () => {
    expect(toolHintText('picker', rasterContext, 'MacIntel')).toBe('Click to sample the active color target; Option-click samples the opposite one.');
    expect(toolHintText('picker', rasterContext, 'Win32')).toBe('Click to sample the active color target; Alt-click samples the opposite one.');
    expect(toolHintText('clone', rasterContext, 'Win32')).toBe('Alt-click or Set source first, then drag to paint pixels.');
    expect(toolHintText('transform', rasterContext, 'Win32')).toContain('Drag a corner to scale (Alt: from center)');
    expect(toolHintText('transform', rasterContext, 'Win32')).toContain('outside it to rotate');
  });

  it('leads crop with the drag', () => {
    expect(toolHintText('crop', rasterContext)).toBe('Drag a crop box, then refine its handles; Enter applies, Esc cancels.');
  });
});

describe('toolHintText in quick mask', () => {
  const quickMaskContext: ToolHintContext = { ...rasterContext, quickMaskActive: true };

  it('says the rerouted stroke writes the selection mask and names the way out', () => {
    for (const tool of ['brush', 'pencil', 'eraser'] as const) {
      expect(toolHintText(tool, quickMaskContext), tool).toBe(QUICK_MASK_PAINT_HINT);
      expect(toolHintText(tool, quickMaskContext), tool).not.toContain('paint pixels');
    }

    expect(QUICK_MASK_PAINT_HINT).toContain(shortcutGlyphLabel(SHORTCUTS.quickMask));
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
    expect(QUICK_MASK_REFUSAL_HINT).toContain(shortcutGlyphLabel(SHORTCUTS.quickMask));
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
      hint: 'Option-click or Set source first, then drag to paint pixels.',
      label: 'Clone',
      shortcut: 'S',
    });
  });

  it('updates toolbar guidance from the current edit context', () => {
    expect(toolTooltipMeta('brush', { ...rasterContext, activeLayer: { locked: true, type: 'raster' } })).toMatchObject({
      hint: 'Select an unlocked pixel layer to paint.',
    });
  });
});

describe('toolHintStatusMeta', () => {
  it('packages the active tool hint for truncated status-bar display', () => {
    const hint = toolHintText('marquee', { ...rasterContext, hasSelection: true });
    expect(hint).toContain('Shift adds');
    expect(toolHintStatusMeta('marquee', { ...rasterContext, hasSelection: true })).toEqual({
      ariaLabel: 'Tool hint: ' + hint,
      label: hint,
      tooltip: hint,
    });
  });
});

it('describes the explicit distort mode', () => {
  expect(toolHintText('transform', { activeLayer: { type: 'raster', locked: false }, editingMask: false, hasDocument: true, hasSelection: false, transformMode: 'distort' })).toBe(transformToolHint('distort'));
});

describe('toolHintText while Ask marks the photo', () => {
  const POINT_HINT = 'Click an object or background on the photo · Esc cancels';
  const BRUSH_HINT = 'Brush over the part to change · Esc finishes';
  const BRUSH_REFINE_HINT_MAC = 'Drag to add · ⌥-drag to take away · Esc finishes';
  const DOWNLOAD_HINT = 'Downloading the object finder…';
  const FINDING_HINT = 'Finding the object…';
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
    expect(askAreaHintText('brush', { hasMark: true }, 'Win32')).toBe('Drag to add · Alt-drag to take away · Esc finishes');
    expect(askAreaHintText('brush', { hasMark: true }, 'Linux x86_64')).toContain('Alt-drag to take away');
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
