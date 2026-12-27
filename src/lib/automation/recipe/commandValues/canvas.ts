import type { EditorCommandParamSpec } from '@/lib/automation/recipe/editorCommands';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { CANVAS_ANCHORS, RESAMPLE_ITEMS } from '@/lib/document/canvasWindowChoices';
import { FILL_BLENDS, FILL_OPACITY, FILL_WITH, TRIM_BASES, TRIM_TOLERANCE } from '@/lib/document/fillAndTrimChoices';
import { MULTI_LAYER_MERGE_MAX_INPUTS } from '@/lib/multiLayerMerge';
import { CROP_PRESETS } from '@/tools/cropPresets';

const yesOrNo = (name: string): EditorCommandParamSpec => Object.freeze({ kind: 'boolean', name });
const choice = (name: string, options: readonly string[]): EditorCommandParamSpec => Object.freeze({ kind: 'enum', name, options: Object.freeze([...options]) });
const whole = (name: string, min: number, max: number): EditorCommandParamSpec => Object.freeze({ integer: true, kind: 'number', max, min, name });
const real = (name: string, min: number, max: number): EditorCommandParamSpec => Object.freeze({ integer: false, kind: 'number', max, min, name });
const optional = (spec: EditorCommandParamSpec): EditorCommandParamSpec => Object.freeze({ ...spec, optional: true });
/** Counts only when another value asks for a color; the command says so when it is missing then. */
const COLOR = optional({ kind: 'color', name: 'color' });
const SIDES = [whole('width', 1, MAX_PROJECT_DIMENSION), whole('height', 1, MAX_PROJECT_DIMENSION)];

/** What fills the space Canvas Size adds: nothing, or the command's `color`. */
export const CANVAS_COMMAND_FILLS = ['transparent', 'color'] as const;
/** `automatic` is how the Trim window opens: the see-through border if there is one, otherwise the top-left color. */
export const TRIM_COMMAND_BASES = ['automatic', ...TRIM_BASES] as const;
/** `detail` is Image Size's Detail as the window sets it, for a photo that grows. */
export const IMAGE_SIZE_COMMAND_PIXELS = [...RESAMPLE_ITEMS.map((item) => item.value), 'detail'] as const;
/** Every named crop shape from `CROP_PRESETS`, without Free. */
export const CROP_COMMAND_SHAPES = Object.freeze(CROP_PRESETS.filter((preset) => preset.value !== 'free').map((preset) => preset.value));
/** What happens to the corners when turning by an arbitrary angle: cut them away, or keep the whole turned photo with empty corners. */
export const ROTATE_COMMAND_CORNERS = ['crop', 'keep'] as const;

/** The values of the commands that change the photo's frame, its size, its guides and its fill, by command id. */
export const CANVAS_COMMAND_VALUES: Readonly<Record<string, readonly EditorCommandParamSpec[]>> = Object.freeze({
  // With `keepShape` the width decides, and a height that does not go with it is refused.
  'editor.image.image-size': [...SIDES, yesOrNo('keepShape'), choice('pixels', IMAGE_SIZE_COMMAND_PIXELS)],
  'editor.image.canvas-size': [...SIDES, choice('anchor', CANVAS_ANCHORS), choice('fill', CANVAS_COMMAND_FILLS), COLOR],
  'editor.image.content-aware-scale': SIDES,
  'editor.image.crop-to-shape': [choice('shape', CROP_COMMAND_SHAPES), optional(choice('place', CANVAS_ANCHORS))],
  'editor.image.crop-to-box': [
    whole('x', 0, MAX_PROJECT_DIMENSION), whole('y', 0, MAX_PROJECT_DIMENSION),
    // A program that wants a final size would otherwise cut that many pixels out of the middle of a large photo.
    Object.freeze({ ...SIDES[0]!, about: "in the photo's own pixels; nothing is scaled. For an exact final size, crop to that shape first, then run editor.image.image-size" }),
    SIDES[1]!,
  ],
  // Positive `degrees` turns clockwise, negative turns counter-clockwise.
  'editor.image.rotate-by-angle': [real('degrees', -180, 180), choice('corners', ROTATE_COMMAND_CORNERS)],
  'editor.image.trim': [
    choice('basis', TRIM_COMMAND_BASES), whole('tolerance', TRIM_TOLERANCE.min, TRIM_TOLERANCE.max), whole('margin', 0, MAX_PROJECT_DIMENSION),
    yesOrNo('top'), yesOrNo('right'), yesOrNo('bottom'), yesOrNo('left'),
  ],
  'editor.view.new-guide': [choice('direction', ['vertical', 'horizontal']), whole('position', 0, MAX_PROJECT_DIMENSION)],
  // What is left out is as the window starts: normal, 100, false, false.
  'editor.edit.fill': [
    choice('with', FILL_WITH), COLOR, optional(choice('blend', FILL_BLENDS.map((item) => item.value))),
    optional(whole('opacity', FILL_OPACITY.min, FILL_OPACITY.max)), optional(yesOrNo('preserveTransparency')), optional(yesOrNo('onNewLayer')),
  ],
  // The layer's number from the top of the Layers panel, layers in groups included; 0 is the chosen one.
  'editor.layer.duplicate-layer-with-options': [whole('layer', 0, 100_000)],
  // `still` is which of the chosen photos stays where it is, counted from the top one; 0 leaves the choice to the app.
  'editor.layer.line-up-photos': [whole('still', 0, MULTI_LAYER_MERGE_MAX_INPUTS), yesOrNo('cropToShared'), yesOrNo('matchColor')],
});
