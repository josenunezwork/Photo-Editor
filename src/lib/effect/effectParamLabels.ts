import type { ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

/**
 * Inspector and History wording for parameters whose registry `label` reads differently from the
 * on-photo pill. Registry labels stay as they are: the Ask admission policy matches goal words
 * against them ("radius x 5", "size x 4"), so a relabel there would change which goals it admits.
 */
const DISPLAY_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'gaussian-blur': { stdDevX: 'Horizontal radius', stdDevY: 'Vertical radius' },
  'box-blur': { radiusX: 'Horizontal radius', radiusY: 'Vertical radius' },
  clouds: { color1: 'Low color', color2: 'High color' },
  emboss: { azimuth: 'Light angle', elevation: 'Light height' },
  glitch: { blockSize: 'Block size', rgbShift: 'RGB shift' },
  'lens-correction': { main: 'Curvature', edge: 'Edge curvature', xShift: 'X shift', yShift: 'Y shift', caRed: 'Red fringe', caBlue: 'Blue fringe' },
  'lens-distortion': { main: 'Curvature', edge: 'Edge curvature' },
  'noise-hsv': { holdness: 'Softness', valueDistance: 'Brightness' },
  pixelize: { ratioX: 'Tile fill X', ratioY: 'Tile fill Y' },
};

export function effectParamDisplayLabel(opType: string, spec: Pick<ParamSpec, 'name' | 'label'>): string {
  const labels = Object.hasOwn(DISPLAY_LABELS, opType) ? DISPLAY_LABELS[opType] : undefined;
  return labels && Object.hasOwn(labels, spec.name) ? labels[spec.name]! : spec.label;
}

/** Units the registry leaves out. A spread of hue is an amount in degrees, not a direction. */
const DISPLAY_SUFFIXES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  clarity: { radius: ' px' },
  'noise-hsv': { hueDistance: '°' },
};

/**
 * Whether people read this parameter as a percentage: a stored share or multiple of one (0..1, -1..1, 0..3) in fine
 * steps, with no unit of its own. Display only: the stored value, History and automation keep the registry's range.
 */
export function readsAsPercent(spec: ParamSpec): boolean {
  return spec.kind === 'slider' && !spec.suffix?.trim() && spec.step <= 0.05 && spec.max - spec.min <= 10;
}

/** False for a setting the effect ignores while another holds its present value; the inspector leaves its row out. */
export function effectParamApplies(node: Pick<AdjustmentNode, 'params' | 'type'>, name: string): boolean {
  // A radial shift points away from the middle everywhere, so the shader never reads Angle.
  return !(node.type === 'chromatic-aberration' && name === 'angle' && node.params.mode !== 'linear');
}

const displaySpecs = new WeakMap<ParamSpec, ParamSpec>();

/** The spec with its display label and unit; the same object for the same input, so memoised controls keep skipping renders. */
export function effectParamDisplaySpec(opType: string, spec: ParamSpec): ParamSpec {
  const label = effectParamDisplayLabel(opType, spec);
  const suffix = Object.hasOwn(DISPLAY_SUFFIXES, opType) && Object.hasOwn(DISPLAY_SUFFIXES[opType]!, spec.name)
    ? DISPLAY_SUFFIXES[opType]![spec.name] : undefined;
  if (label === spec.label && !suffix) return spec;
  let display = displaySpecs.get(spec);
  if (!display) {
    display = suffix && (spec.kind === 'slider' || spec.kind === 'angle') ? { ...spec, kind: 'slider', label, suffix } : { ...spec, label };
    displaySpecs.set(spec, display);
  }
  return display;
}
