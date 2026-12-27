import { SHORTCUTS } from '@/lib/shell/shortcutLabels';
import type { ToolId } from '@/model/EditorValueTypes';
import type { ToolGestureContext } from './toolGestures';

/**
 * What the hand can do with each tool: the rows behind the status bar's "?" mark. `keys` is a chord in the
 * `SHORTCUTS` spelling ("Alt+click"); parts that are not keys (click, drag) are printed as words.
 */
export interface ToolGesture { readonly keys: string; readonly does: string }

const row = (keys: string, does: string): ToolGesture => ({ keys, does });

const SIZE = row(SHORTCUTS.brushSizeDown + ' / ' + SHORTCUTS.brushSizeUp, 'Smaller or larger');
const RESIZE = row(SHORTCUTS.brushAdjustDrag, 'Resize on the photo');
const LINE = row('Shift+click', 'Straight line from the last stroke');
const CANCEL = row('Esc', 'Cancel');
const COMBINE = [row('Shift+drag', 'Add to the selection'), row('Alt+drag', 'Take away from it'), row(SHORTCUTS.selectNone, 'Deselect')];
const COMBINE_CLICK = [row('Shift+click', 'Add to the selection'), row('Alt+click', 'Take away from it'), row(SHORTCUTS.selectNone, 'Deselect')];

const paint = (does: string) => [row('Drag', does), LINE, SIZE, RESIZE];

const GESTURES: Record<ToolId, (context: ToolGestureContext) => readonly ToolGesture[]> = {
  move: () => [row('Drag', 'Move the layer'), row('Shift+drag', 'Keep to one direction'), row('Arrows', 'Nudge by 1 px'), row('Shift+Arrows', 'Nudge by 10 px')],
  transform: ({ transformMode = 'scale' }) => transformMode !== 'scale'
    ? [row('Drag a corner', transformMode === 'distort' ? 'Distort' : 'Pull both corners of its side'), ...(transformMode === 'distort' ? [row('Alt+Shift+drag', 'Pull both corners of its side')] : []), row('Enter', 'Apply'), CANCEL]
    : [row('Drag a corner', 'Scale'), row('Alt+drag', 'Scale from the center'), row('Drag outside', 'Rotate'), row('Shift', 'Turn in 15° steps'), CANCEL],
  marquee: ({ hasSelection }) => hasSelection
    ? [row('Drag', 'Select again'), row('Drag inside', 'Move the outline'), ...COMBINE]
    : [row('Drag', 'Select an area'), row('Shift', 'Equal sides, while dragging'), row('Alt', 'Draw from the center'), row('Space', 'Move it as you draw'), CANCEL],
  lasso: ({ hasSelection, lassoMode, steady }) => {
    if (lassoMode === 'polygon') {
      return [row('Click', 'Add a point'), row('Shift', 'Snap to 45°'), row('Backspace', 'Remove the last point'), row('Enter', 'Close the shape'), CANCEL];
    }
    const first = row('Drag', lassoMode === 'ring-assist' ? 'Circle an object to find its edge' : steady ? 'Draw roughly around a thing to snap to its edge' : 'Draw around an area');
    return hasSelection ? [first, ...COMBINE] : [first, row('Space', 'Move it as you draw'), CANCEL];
  },
  magneticLasso: () => [row('Click', 'Start, or pin the path to an edge'), row('Backspace', 'Remove the last anchor'), row('Enter', 'Close the shape'), CANCEL],
  wand: ({ hasSelection }) => [row('Click', 'Select similar pixels'), row('Hover', 'Preview the selection'), ...(hasSelection ? COMBINE_CLICK : [])],
  quickSelect: ({ hasSelection }) => [...(hasSelection ? [] : [row('Click', 'Select the whole thing')]), row('Drag', 'Select up to the edges'), ...(hasSelection ? [row('Shift+click', 'Add the whole thing'), row('Alt+drag', 'Take away from it'), row(SHORTCUTS.selectNone, 'Deselect')] : []), SIZE, CANCEL],
  crop: () => [row('Drag', 'Draw a new box, or pull a handle'), row('Arrows', 'Nudge by 1 px'), row('Enter', 'Apply'), row('Esc', 'Start over')],
  brush: ({ steady }) => [...paint('Paint'), ...(steady ? [row('Hold still', 'Turn into a smooth line, arc or circle')] : []), row('Alt+click', 'Pick a color from the photo'), row(SHORTCUTS.swapColors, 'Swap the two colors')],
  pencil: () => [...paint('Draw with a hard edge'), row('Alt+click', 'Pick a color from the photo'), row(SHORTCUTS.swapColors, 'Swap the two colors')],
  eraser: ({ steady }) => [...paint('Erase to transparent'), ...(steady ? [row('Hold still', 'Turn into a smooth line, arc or circle')] : [])],
  bucket: () => [row('Click', 'Fill similar pixels'), row('Alt+click', 'Pick a color from the photo'), row(SHORTCUTS.swapColors, 'Swap the two colors')],
  gradient: () => [row('Drag', 'Draw from start to end'), row('Shift', 'Snap to 45°'), row('Drag a handle', 'Adjust it afterwards'), row('Enter', 'Finish')],
  clone: () => [row('Alt+click', 'Pick what to copy'), ...paint('Paint the copy')],
  heal: ({ healSampled }) => healSampled
    ? [row('Alt+click', 'Pick clean texture'), ...paint('Heal the mark')]
    : [row('Click', 'Remove a speck'), row('Drag', 'Find and heal along a line or scratch'), row('Alt+click', 'Pick the source yourself'), SIZE, RESIZE],
  historyBrush: () => paint('Bring this place back'),
  dodgeBurn: ({ steady }) => [...paint('Lighten or darken'), ...(steady ? [row('Steady', 'Keep inside the edge you began on')] : [])],
  sponge: ({ steady }) => [...paint('Add or remove color'), ...(steady ? [row('Steady', 'Keep inside the edge you began on')] : [])],
  blurSharpen: () => [...paint('Blur or sharpen'), row('Alt+drag', 'Do the opposite')],
  smudge: () => paint('Smear color'),
  liquify: () => [row('Drag', 'Warp the photo'), row('Alt+drag', 'Reverse Grow, Shrink and Twirl'), SIZE, RESIZE, CANCEL],
  text: () => [row('Click', 'Start typing, or edit text already there'), row('Drag', 'Draw a box for the text')],
  pen: () => [row('Click', 'Add a corner'), row('Drag', 'Add a curve'), row('Shift', 'Snap to 45°'), row('Backspace', 'Remove the last point'), row('Enter', 'Finish the path'), row('Click an end', 'Go on with that path'), row('Click the outline', 'Add a point to it'), row('Click a point', 'Take it away'), row('Shift+click', 'Start a new path there'), CANCEL],
  directSelect: () => [row('Drag', 'Move an anchor, handle or corner'), row('Alt+drag', 'Break a curve’s handles apart'), row('Arrows', 'Nudge by 1 px'), row('Shift+Arrows', 'Nudge by 10 px')],
  shape: ({ readyShapeArmed }) => [
    row('Drag', 'Draw the shape'),
    row('Shift', readyShapeArmed ? 'Change proportions, while dragging' : 'Equal sides, while dragging'),
    row('Alt', 'Draw from the center'),
    row('Space', 'Move it as you draw'),
    CANCEL,
  ],
  picker: () => [row('Click', 'Pick this color'), row('Alt+click', 'Pick for the other swatch')],
  measure: () => [row('Drag', 'Measure along something'), row('Alt+drag', 'Let the ends go free')],
  zoom: () => [row('Click', 'Zoom in'), row('Alt+click', 'Zoom out'), row('Drag', 'Frame an area'), row('Alt+drag', 'Zoom smoothly')],
  hand: () => [row('Drag', 'Move around the photo')],
};

const ANYWHERE: readonly ToolGesture[] = [
  row('Space+drag', 'Move around the photo'),
  row('Alt+scroll', 'Zoom at the pointer'),
];

export function toolGestures(tool: ToolId, context: ToolGestureContext): readonly ToolGesture[] {
  return GESTURES[tool](context);
}

/** The gestures every tool leaves alone, minus the one the Hand tool already is. */
export function anywhereGestures(tool: ToolId): readonly ToolGesture[] {
  return tool === 'hand' ? ANYWHERE.slice(1) : ANYWHERE;
}
