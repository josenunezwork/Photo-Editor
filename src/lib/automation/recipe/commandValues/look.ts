import { COLOR_RANGE_MODE_OPTIONS } from '@/lib/color/colorRange';
import type { EditorCommandParamSpec } from '@/lib/automation/recipe/editorCommands';
import {
  SCREENSHOT_FRAMES, SCREENSHOT_MAX_CORNERS, SCREENSHOT_MAX_SPACE, SCREENSHOT_SHADOWS, SCREENSHOT_SIZES, SCREENSHOT_SOFTENED_COUNT,
} from '@/lib/shell/screenshotChoices';
import { LONGEST_EXPRESSION } from '@/lib/photoMap/mapLimits';
import { SKY_MOOD_OPTIONS } from '@/lib/sky/skyMoods';
import { TRACE_MAX_COLORS, TRACE_MIN_COLORS, TRACE_PRESETS } from '@/lib/vector/traceChoices';
import { ADDED_LIGHT_BOUNDS, MAX_ADDED_LAMPS } from '@/model/AddedLight';

/** One line on a sign or a label; the window sets no limit of its own. */
const LONGEST_LINE = 120;

const whole = (name: string, min: number, max: number): EditorCommandParamSpec => ({ kind: 'number', integer: true, max, min, name });
const percent = (name: string, min = 0): EditorCommandParamSpec => whole(name, min, 100);
const share = (name: 'x' | 'y'): EditorCommandParamSpec => ({ kind: 'number', integer: false, ...ADDED_LIGHT_BOUNDS[name], name });
const edge = (name: string): EditorCommandParamSpec => ({ kind: 'number', integer: false, max: 1, min: 0, name });
const choice = (name: string, options: readonly string[]): EditorCommandParamSpec => ({ kind: 'enum', name, options });
const lightValue = (name: 'size' | 'softness' | 'strength' | 'warmth') => whole(name, ADDED_LIGHT_BOUNDS[name].min, ADDED_LIGHT_BOUNDS[name].max);

/** What the commands that change a photo's look and background take instead of opening their window. `lookCommands.ts` runs them. */
export const LOOK_COMMAND_VALUES: Readonly<Record<string, readonly EditorCommandParamSpec[]>> = {
  // `color` counts only for the background `color`, and has to be there then. `photo` is the 1-based tab index for `photo` (optional when exactly one other photo is open).
  'editor.select.replace-background': [choice('background', ['color', 'transparent', 'photo']), { kind: 'color', name: 'color', optional: true }, { ...whole('photo', 1, 1000), optional: true }],
  // The box around one line of old words, from 0 to 1 across and down the photo. Font, size, color and capitals come from the old words.
  'editor.edit.change-words-in-photo': [
    { kind: 'text', maxLength: LONGEST_LINE, minLength: 1, multiline: false, name: 'words' },
    edge('left'), edge('top'), edge('right'), edge('bottom'),
  ],
  // `ground`: `found` is where the thing stands by the app's own look, `none` is everything equally soft, `height` takes
  // `groundHeight`, in percent of the photo's height above its lower edge.
  'editor.filter.background-blur': [percent('blur', 1), choice('ground', ['found', 'none', 'height']), { ...percent('groundHeight'), optional: true }],
  'editor.filter.recover-detail': [whole('strength', 0, 130)],
  'editor.image.sky': [choice('mood', SKY_MOOD_OPTIONS.map(({ id }) => id)), percent('strength'), percent('landLight')],
  // Gives every part of the photo a number, and says of each where it is, how large, of what color, how light and sharp.
  'editor.select.photo-map': [
    { about: 'true for the photo with the numbers drawn on it too, as a JPEG', default: false, kind: 'boolean', name: 'picture' },
    { about: 'true to number the photo anew; otherwise the numbers stay with their places after an edit', default: false, kind: 'boolean', name: 'renew' },
  ],
  // Selects by a sum over those numbers. `partExpression.ts` holds every word it may have.
  'editor.select.parts': [
    { about: 'a sum over the numbers of editor.select.photo-map: "12 + 13 - 4, grow 3, soft 2", "the darker half of 7", "the left third of (9 + 10)", "the lighter 20% of 5", "the rim of 5, 8 wide", "all - 6"; changes after a comma are grow, shrink, soft, smooth (pixels) and fill (closes holes)', kind: 'text', maxLength: LONGEST_EXPRESSION, minLength: 1, multiline: false, name: 'parts' },
    { about: 'true for a picture of what is selected too, as a JPEG: the rest is dark, and the numbers are on it', default: false, kind: 'boolean', name: 'picture' },
    { default: 'replace', kind: 'enum', name: 'mode', options: COLOR_RANGE_MODE_OPTIONS.map(({ value }) => value) },
  ],
  // Finds the sky and selects it; nothing is changed when the photo has none.
  'editor.select.sky': [{ default: 'replace', kind: 'enum', name: 'mode', options: COLOR_RANGE_MODE_OPTIONS.map(({ value }) => value) }],
  // With a box it finds the one thing in it; without one, the subject of the photo.
  'editor.select.subject': [
    ...(['x', 'y'] as const).map((name): EditorCommandParamSpec => ({ ...whole(name, 0, 100_000), about: `${name === 'x' ? 'left' : 'upper'} edge of a box around the one thing you want, in pixels of the photo`, optional: true })),
    ...(['width', 'height'] as const).map((name): EditorCommandParamSpec => ({ ...whole(name, 8, 100_000), about: 'of that box, in pixels of the photo', optional: true })),
    { default: 'replace', kind: 'enum', name: 'mode', options: COLOR_RANGE_MODE_OPTIONS.map(({ value }) => value) },
  ],
  // `light` is the light's number: one that is there is changed, the next free number adds one. `x` and `y` go from 0 to 1.
  'editor.image.add-light': [whole('light', 1, MAX_ADDED_LAMPS), share('x'), share('y'), lightValue('strength'), lightValue('size'), lightValue('warmth'), lightValue('softness')],
  // `reference` is the place of an open photo in the row of tabs, from the left.
  'editor.image.match-color-to-reference': [whole('reference', 1, 1000), percent('strength', 1)],
  // Two open photos by their place in the row of tabs, from the left: one before and one after an edit. The steps land on the photo that is open.
  'editor.image.learn-from-pair': [whole('before', 1, 1000), whole('after', 1, 1000)],
  // Moves what is selected, with its shadow, and fills the place it leaves.
  'editor.edit.move-a-thing': (['right', 'down'] as const).map((name): EditorCommandParamSpec => ({ kind: 'number', integer: true, max: 100_000, min: -100_000, name, about: `pixels of the photo to move what is selected; below 0 it goes ${name === 'right' ? 'left' : 'up'}`, default: 0 })),
  'editor.image.quiet-a-thing': [percent('quiet', 1)],
  // `softened` is one of the backgrounds made from the screenshot's own colors; `color` counts only for a plain background.
  'editor.image.screenshot': [
    choice('size', SCREENSHOT_SIZES), choice('background', ['softened', 'plain']), whole('softened', 1, SCREENSHOT_SOFTENED_COUNT), { kind: 'color', name: 'color' },
    choice('frame', SCREENSHOT_FRAMES), { kind: 'boolean', name: 'trimEmptyRim' }, whole('space', 0, SCREENSHOT_MAX_SPACE), whole('corners', 0, SCREENSHOT_MAX_CORNERS),
    choice('shadow', SCREENSHOT_SHADOWS),
  ],
  'editor.layer.turn-into-shapes': [
    choice('kind', TRACE_PRESETS), whole('colors', TRACE_MIN_COLORS, TRACE_MAX_COLORS), percent('detail'), percent('smoothness'), { kind: 'boolean', name: 'leaveBackgroundOut' },
  ],
};
