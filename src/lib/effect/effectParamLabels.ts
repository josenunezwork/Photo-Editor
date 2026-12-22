import type { ParamSpec, SliderParamSpec } from '@/engine/ops/registry';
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
};

export function effectParamDisplayLabel(opType: string, spec: Pick<ParamSpec, 'name' | 'label'>): string {
  const labels = Object.hasOwn(DISPLAY_LABELS, opType) ? DISPLAY_LABELS[opType] : undefined;
  return labels && Object.hasOwn(labels, spec.name) ? labels[spec.name]! : spec.label;
}

/** A 0..1 amount with a step of 0.01 or coarser is shown, typed and spoken as a percentage. */
export function readsAsPercent(spec: Pick<SliderParamSpec, 'max' | 'min' | 'step' | 'suffix'>): boolean {
  return spec.min >= 0 && spec.max <= 1 && spec.step >= 0.01 && !spec.suffix?.trim();
}

/** False for a setting the effect ignores while another holds its present value; the inspector leaves its row out. */
export function effectParamApplies(node: Pick<AdjustmentNode, 'params' | 'type'>, name: string): boolean {
  // A radial shift points away from the middle everywhere, so the shader never reads Angle.
  return !(node.type === 'chromatic-aberration' && name === 'angle' && node.params.mode !== 'linear');
}

const displaySpecs = new WeakMap<ParamSpec, ParamSpec>();

/** The spec with its display label; the same object for the same input, so memoised controls keep skipping renders. */
export function effectParamDisplaySpec(opType: string, spec: ParamSpec): ParamSpec {
  const label = effectParamDisplayLabel(opType, spec);
  if (label === spec.label) return spec;
  let display = displaySpecs.get(spec);
  if (!display) {
    display = { ...spec, label };
    displaySpecs.set(spec, display);
  }
  return display;
}
