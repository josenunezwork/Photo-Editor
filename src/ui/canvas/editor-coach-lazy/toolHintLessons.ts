import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import { altKeyName, shortcutDisplayLabel } from '@/lib/shell/shortcutLabels';

import type { GesturePicture } from './GestureDrawing';

export interface ToolLesson {
  readonly picture: GesturePicture;
  /** A key held for the gesture itself, printed as a cap before `does`. */
  readonly hold?: string;
  readonly does: string;
  /** The key worth knowing next; a space parts two keys. */
  readonly also?: readonly [key: string, does: string];
  /** What counts as having made the gesture. `press` is a click or a drag. */
  readonly made: 'drag' | 'press' | 'alt-press';
}

const SIZE = ['[ ]', 'changes size'] as const;

/**
 * The one gesture that gets a person going with `tool`, in the mode it is in; `movesSelection`: Move would take the selected
 * pixels, `readyShape`: Shape would draw one of its menu, which keeps its proportions by itself.
 */
export function toolLesson(tool: ToolId, options: ToolOptionsState, movesSelection = false, readyShape = false): ToolLesson {
  const alt = altKeyName();
  switch (tool) {
    case 'move': return movesSelection
      ? { picture: 'move', does: 'Drag to move the selected pixels', also: [alt, 'copies them'], made: 'drag' }
      : { picture: 'move', does: 'Drag to move the layer', also: ['Shift', 'keeps it straight'], made: 'drag' };
    case 'transform': return { picture: 'transform', does: 'Drag a corner to resize', also: [alt, 'keeps the center'], made: 'drag' };
    case 'marquee': return { picture: options.marqueeShape === 'ellipse' ? 'ellipse' : 'marquee', does: 'Drag across what you want', also: ['Shift', 'keeps sides equal'], made: 'drag' };
    case 'lasso': return options.lassoMode === 'polygon'
      ? { picture: 'points', does: 'Click around what you want', also: ['Enter', 'closes it'], made: 'press' }
      : { picture: 'lasso', does: 'Draw around what you want', also: ['Shift', 'adds more'], made: 'drag' };
    case 'magneticLasso': return { picture: 'points', does: 'Click an edge, then follow it', also: ['Enter', 'closes it'], made: 'press' };
    case 'wand': return { picture: 'wand', does: 'Click a color to select it', also: ['Shift', 'adds more'], made: 'press' };
    case 'quickSelect': return { picture: 'quickSelect', does: 'Paint over what you want', also: [alt, 'takes away'], made: 'press' };
    case 'crop': return { picture: 'crop', does: 'Drag a corner', also: ['Enter', 'applies'], made: 'drag' };
    case 'brush': return { picture: 'paint', does: 'Drag to paint', also: SIZE, made: 'press' };
    case 'pencil': return { picture: 'pencil', does: 'Drag to draw', also: SIZE, made: 'press' };
    case 'eraser': return { picture: 'erase', does: 'Drag to erase', also: SIZE, made: 'press' };
    case 'bucket': return { picture: 'fill', does: 'Click an area to fill it', also: [alt, 'picks a color'], made: 'press' };
    case 'gradient': return { picture: 'gradient', does: 'Drag from start to end', also: ['Shift', 'keeps it straight'], made: 'drag' };
    case 'clone': return { picture: 'clone', hold: alt, does: 'click what to copy, then paint', made: 'alt-press' };
    case 'heal': return options.healAutomatic === false
      ? { picture: 'clone', hold: alt, does: 'click clean texture, then paint', made: 'alt-press' }
      : { picture: 'heal', does: 'Paint over a blemish', also: SIZE, made: 'press' };
    case 'historyBrush': return { picture: 'erase', does: 'Paint over a place to bring it back', also: SIZE, made: 'press' };
    case 'dodgeBurn': return { picture: 'paint', does: options.dodgeBurnMode === 'burn' ? 'Drag to darken' : 'Drag to lighten', also: SIZE, made: 'press' };
    case 'sponge': return { picture: 'paint', does: options.spongeMode === 'desaturate' ? 'Drag to mute color' : 'Drag to boost color', also: SIZE, made: 'press' };
    case 'blurSharpen': return { picture: 'paint', does: options.blurSharpenMode === 'sharpen' ? 'Drag to sharpen' : 'Drag to blur', also: [alt, 'does the opposite'], made: 'press' };
    case 'smudge': return { picture: 'paint', does: 'Drag to smear color', also: SIZE, made: 'drag' };
    case 'liquify': return { picture: 'liquify', does: 'Drag to warp the photo', also: SIZE, made: 'press' };
    case 'text': return { picture: 'text', does: 'Click where words should go', also: [shortcutDisplayLabel('Cmd Enter'), 'finishes'], made: 'press' };
    case 'pen': return { picture: 'points', does: 'Click to place points', also: ['Enter', 'finishes'], made: 'press' };
    case 'directSelect': return { picture: 'reshape', does: 'Drag a point to reshape', also: [alt, 'bends one side'], made: 'drag' };
    case 'shape': return { picture: 'shape', does: 'Drag to draw a shape', also: ['Shift', readyShape ? 'stretches it' : 'keeps sides equal'], made: 'drag' };
    case 'picker': return { picture: 'pick', does: 'Click a color to use it', also: [alt, 'sets the other'], made: 'press' };
    case 'measure': return { picture: 'measure', does: 'Drag along something to measure it', also: [alt, 'lets the ends go free'], made: 'drag' };
    case 'zoom': return { picture: 'zoom', does: 'Click to zoom in', also: [alt, 'zooms out'], made: 'press' };
    case 'hand': return { picture: 'pan', does: 'Drag to move around', also: ['Space', 'works in any tool'], made: 'drag' };
  }
}
