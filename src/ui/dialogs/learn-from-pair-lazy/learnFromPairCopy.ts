import type { OpPresetNode } from '@/engine/ops/presets';
import { getOpDefinition, HUE_RANGE_LABELS, isCurveMap, opDisplayLabel } from '@/engine/ops/registry';
import type { LearnedFromPair } from '@/lib/automation/generalImage/learnFromPair/learnStepsFromPair';
import type { UnexplainedPlace } from '@/lib/automation/generalImage/learnFromPair/unexplainedPlaces';
import { countNoun } from '@/lib/shell/copyFormat';
import type { CurveControlPoint } from '@/model/AdjustmentNode';

export type LearnedSteps = Extract<LearnedFromPair, { ok: true }>;

export const LEARN_FROM_PAIR_COPY = {
  title: 'Learn From a Pair',
  subtitle: 'Choose a photo before and after its edit. The steps between them are worked out on this device.',
  before: 'Before',
  after: 'After',
  steps: 'With the Steps',
  drop: 'Drop a photo here',
  choose: 'Choose Photo',
  file: 'From a File…',
  openPhotos: 'Open photos',
  projectPhotos: 'From This Project',
  reading: 'Opening…',
  unreadable: (name: string) => `“${name}” could not be opened. Choose another photo.`,
  waiting: 'The same photo with the steps appears here.',
  learning: 'Working out the steps…',
  failed: 'The steps could not be worked out, and your photos are unchanged. Try again with other photos.',
  otherPhoto: 'These two do not show the same photo. Choose the same photo before and after its edit.',
  noSteps: 'Light and color are the same in both. There is no step to learn.',
  found: (count: number) => `Found ${countNoun(count, 'Step')}`,
  roughly: 'These steps come near the after, but do not reach it everywhere.',
  look: 'Name of the Look',
  lookName: 'Look from a Pair',
  save: 'Save Look',
  saved: 'Saved in Looks',
  cancel: 'Cancel',
  use: 'Use on This Photo',
  give: (photos: number) => `Give to ${countNoun(photos, 'Project Photo')}…`,
  finished: 'The photo that is open is the finished one',
  used: 'The steps are on this photo',
  step: 'Learn From a Pair',
  already: 'These steps are on this photo already.',
  refused: 'The steps could not be laid on this photo, and it is unchanged. Save them as a Look to use them on another one.',
} as const;

const signed = (value: number, unit = ''): string => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toString()}${unit}`;
const percent = (value: unknown): number => Math.round((typeof value === 'number' ? value : 0) * 100);

function curveWords(points: readonly CurveControlPoint[]): string {
  const at = (x: number) => points.reduce((best, point) => (Math.abs(point.x - x) < Math.abs(best.x - x) ? point : best));
  const parts = ([['dark tones', 0.25], ['middle', 0.5], ['light tones', 0.75]] as const).flatMap(([name, x]) => {
    const point = at(x), by = Math.round((point.y - point.x) * 100);
    return Math.abs(by) < 2 ? [] : [`${name} ${signed(by)}`];
  });
  return parts.join(', ') || 'fine changes';
}

/** The values of a step as a person reads them on its sliders. */
export function stepValues({ type, params = {} }: OpPresetNode): string {
  if (type === 'curves' && isCurveMap(params.curves)) {
    const { red, green, blue, value } = params.curves, colored = [red, green, blue].some(points => points.some(({ x, y }) => Math.abs(x - y) > 0.02));
    const words = curveWords(value);
    return colored ? `${words}, colors apart` : words;
  }
  if (type === 'hue-saturation') {
    const list = (name: string) => (Array.isArray(params[name]) ? params[name] as readonly number[] : []);
    const parts = HUE_RANGE_LABELS.flatMap((range, i) => {
      const own = ([['hue', 180, '°'], ['saturation', 100, ''], ['lightness', 100, '']] as const)
        .flatMap(([name, scale, unit]) => { const by = Math.round((list(name)[i] ?? 0) * scale); return Math.abs(by) < 3 ? [] : [`${name} ${signed(by, unit)}`]; });
      return own.length > 0 ? [`${range}: ${own.join(', ')}`] : [];
    });
    return parts.join('; ') || 'fine changes';
  }
  if (type === 'exposure') return signed(Math.round(Number(params.exposure) * 100) / 100, ' stops');
  return getOpDefinition(type).params.flatMap(({ kind, label, name }) => {
    const shown = type !== 'vignette' || name === 'amount' || name === 'midpoint' || name === 'feather', by = percent(params[name]);
    return kind === 'slider' && shown && name !== 'radius' && by !== 0 ? [`${label.toLowerCase()} ${name === 'midpoint' || name === 'feather' ? by.toString() : signed(by)}`] : [];
  }).join(', ');
}

export const stepName = ({ type }: OpPresetNode): string => opDisplayLabel(type);

/** Where a place lies, in the words a person would use. */
function whereabouts({ bottom, left, right, top }: UnexplainedPlace): string {
  const x = (left + right) / 2, y = (top + bottom) / 2, side = x < 0.38 ? 'left' : x > 0.62 ? 'right' : '', height = y < 0.38 ? 'upper' : y > 0.62 ? 'lower' : '';
  if (!side && !height) return 'in the middle';
  return side && height ? `at the ${height} ${side}` : side ? `on the ${side}` : height === 'upper' ? 'at the top' : 'at the bottom';
}

const PLACE_WORDS: Readonly<Record<UnexplainedPlace['kind'], (place: UnexplainedPlace) => string>> = {
  ground: () => 'The background was replaced.',
  gone: place => `Something is gone ${whereabouts(place)}.`,
  new: place => `Something new stands ${whereabouts(place)}.`,
  other: place => `Something looks different ${whereabouts(place)}.`,
};

/** What the after shows that the steps cannot do, a sentence each. */
export function notExplained({ cropped, nodes, places, turnedDegrees, usual }: LearnedSteps): string[] {
  const lines = [...new Set(places.map(place => PLACE_WORDS[place.kind](place)))];
  const turned = Math.abs(turnedDegrees) >= 0.3;
  if (cropped || turned) lines.push(turned && cropped ? 'The after is cropped and turned.' : turned ? 'The after is turned.' : 'The after is cropped.');
  if (lines.length > 0) lines.push(lines.length > 1 ? 'The steps leave these out.' : 'The steps leave this out.');
  if (nodes.length > 0 && usual > 2.2) lines.push(LEARN_FROM_PAIR_COPY.roughly);
  return lines;
}
