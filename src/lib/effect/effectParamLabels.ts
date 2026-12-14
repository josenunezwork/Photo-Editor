import type { ParamSpec } from '@/engine/ops/registry';

/**
 * Inspector and History wording for parameters whose registry `label` reads differently from the
 * on-photo pill. Registry labels stay as they are: the Ask admission policy matches goal words
 * against them ("radius x 5", "size x 4"), so a relabel there would change which goals it admits.
 */
const DISPLAY_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'gaussian-blur': { stdDevX: 'Horizontal radius', stdDevY: 'Vertical radius' },
  'box-blur': { radiusX: 'Horizontal radius', radiusY: 'Vertical radius' },
};

export function effectParamDisplayLabel(opType: string, spec: Pick<ParamSpec, 'name' | 'label'>): string {
  const labels = Object.hasOwn(DISPLAY_LABELS, opType) ? DISPLAY_LABELS[opType] : undefined;
  return labels && Object.hasOwn(labels, spec.name) ? labels[spec.name]! : spec.label;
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
