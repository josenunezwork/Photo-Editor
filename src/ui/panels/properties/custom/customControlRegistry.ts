import { getOpDefinition, hasOp, type ParamSpec, type SliderParamSpec } from '@/engine/ops/registry';

import { CHANNEL_MIXER_CELLS, type ChannelMixerCell } from './ChannelMixerMatrix';
import type { RadiusGlyphVariant } from './RadiusGlyph';

/**
 * Which control draws which effect parameter. Pure: it reads the op's parameter list and returns the render plan, so
 * every surface that lists effect parameters shows the same controls and the mapping is testable without a DOM.
 *
 * A control only ever replaces the registry control for a parameter it can carry exactly: the same range, step,
 * default and accessible name. Anything the rules do not name keeps today's control.
 */

type ScalarSlider = SliderParamSpec;

export type SingleControl = 'seed' | 'threshold';

export type CustomControlItem =
  | { id: string; control: 'plain'; spec: ParamSpec }
  | { id: string; control: SingleControl; spec: ScalarSlider }
  /** The dial. `amount`: how far something is turned or reaches, so its ring fills from 0; the rest point somewhere. */
  | { id: string; control: 'angle'; spec: ScalarSlider; amount?: boolean }
  /**
   * The shared slider row, which every other amount uses. `tint`: a channel amount in its channel's colour. `mark`: a
   * live picture of a radius, blur or size beside its name. `bands`: a preview of that many tones.
   */
  | { id: string; control: 'row'; spec: ScalarSlider; tint?: string; mark?: RadiusGlyphVariant; bands?: boolean }
  /** The seven hue-shift ranges as a ring; the per-range rows stay below it. */
  | { id: string; control: 'hueRing'; spec: SliderParamSpec }
  | { id: string; control: 'point'; label: string; x: ScalarSlider; y: ScalarSlider }
  | { id: string; control: 'sizePair'; label: string; xLabel: string; yLabel: string; x: ScalarSlider; y: ScalarSlider }
  | { id: string; control: 'whiteBalance'; temperature: ScalarSlider; tint: ScalarSlider }
  | { id: string; control: 'mixer'; label: string; cells: Record<ChannelMixerCell, ScalarSlider> }
  | { id: string; control: 'waveScope'; amplitude: ScalarSlider; wavelength: ScalarSlider; phase: ScalarSlider | null };

/** Every registry parameter this item reads, in plan order (Waves' Phase is read by the scope and keeps its own slider). */
export function itemSpecs(item: CustomControlItem): ParamSpec[] {
  switch (item.control) {
    case 'plain': case 'angle': case 'seed': case 'threshold': case 'row': case 'hueRing':
      return [item.spec];
    case 'point': case 'sizePair': return [item.x, item.y];
    case 'whiteBalance': return [item.temperature, item.tint];
    case 'mixer': return CHANNEL_MIXER_CELLS.map(cell => item.cells[cell]);
    case 'waveScope': return item.phase ? [item.amplitude, item.wavelength, item.phase] : [item.amplitude, item.wavelength];
  }
}

function isScalarSlider(spec: ParamSpec | undefined): spec is ScalarSlider {
  return spec !== undefined && (spec.kind === 'slider' || spec.kind === 'angle')
    && typeof spec.defaultValue === 'number' && Number.isFinite(spec.defaultValue)
    && Number.isFinite(spec.min) && Number.isFinite(spec.max) && spec.max > spec.min && spec.step > 0;
}

const POINT_PAIRS: ReadonlyArray<readonly [string, string]> = [['centerX', 'centerY'], ['posX', 'posY']];
/** `<base>X` + `<base>Y` pairs that are sizes. Offsets are positions and stay as sliders. */
const SIZE_PAIR_BASES = ['stdDev', 'amount', 'size', 'radius', 'ratio'] as const;
/** Lengths a small picture explains: a ring for a reach, a soft dot for a blur, a solid dot for a size. */
const MARKS: Readonly<Record<string, RadiusGlyphVariant>> = {
  radius: 'radius', stdDev: 'radius', blur: 'blur', size: 'size',
  feather: 'blur', dotSize: 'size', blockSize: 'size',
};
/** One colour per colour channel, so a channel amount reads as its channel at a glance. */
export const CHANNEL_TINTS: Readonly<Record<string, string>> = {
  red: '#e5484d', caRed: '#e5484d', green: '#3dae6b', blue: '#4d7bfa', caBlue: '#4d7bfa',
  cyan: '#14b8c8', magenta: '#d94bb8', yellow: '#d9b420',
};
/** A setting that comes first in its effect, before the finer one the registry lists ahead of it. */
const LEAD_PARAMS: Readonly<Record<string, string>> = { exposure: 'exposure' };

/** The shared text of "Center X" / "Center Y", or null when the two labels do not read as one pair. */
function pairLabel(x: ScalarSlider, y: ScalarSlider): string | null {
  const xm = /^(.+) X$/.exec(x.label);
  const ym = /^(.+) Y$/.exec(y.label);
  return xm && ym && xm[1] === ym[1] ? xm[1]! : null;
}

/** "Horizontal radius" / "Vertical radius": the pair is "Radius", its axes read Horizontal and Vertical. */
function directionalPair(x: ScalarSlider, y: ScalarSlider): { label: string; xLabel: string; yLabel: string } | null {
  const xm = /^Horizontal (.+)$/.exec(x.label);
  const ym = /^Vertical (.+)$/.exec(y.label);
  if (!xm || !ym || xm[1] !== ym[1]) return null;
  return { label: xm[1]!.charAt(0).toUpperCase() + xm[1]!.slice(1), xLabel: 'Horizontal', yLabel: 'Vertical' };
}

function sameRange(a: ScalarSlider, b: ScalarSlider): boolean {
  return a.min === b.min && a.max === b.max && a.step === b.step && a.suffix === b.suffix;
}

function singleControl(opType: string, spec: ParamSpec): CustomControlItem | null {
  if (!isScalarSlider(spec)) return null;
  const id = spec.name;
  if (spec.name === 'seed') return { id, control: 'seed', spec };
  // RGB-HSV noise's Hue is how far hues may stray: an amount, so a slider.
  if (((spec.kind === 'angle' && spec.name !== 'hueDistance') || spec.name === 'angle' || spec.name === 'azimuth') && spec.max - spec.min <= 360) {
    return { id, control: 'angle', spec, ...(opType === 'kaleidoscope' ? { amount: true } : null) };
  }
  if (spec.name === 'threshold' && spec.min === 0 && spec.max === 1) return { id, control: 'threshold', spec };
  return {
    id, control: 'row', spec,
    ...(Object.hasOwn(CHANNEL_TINTS, spec.name) ? { tint: CHANNEL_TINTS[spec.name]! } : null),
    ...(Object.hasOwn(MARKS, spec.name) ? { mark: MARKS[spec.name]! } : null),
    ...(spec.name === 'levels' ? { bands: true } : null),
  };
}

/** Seven hue-shift ranges: Hue/Saturation's `hue` parameter. */
export function isHueRangeSpec(spec: ParamSpec): spec is SliderParamSpec {
  return (spec.kind === 'angle' || spec.kind === 'slider') && spec.name === 'hue'
    && Array.isArray(spec.defaultValue) && spec.defaultValue.length === 7;
}

/**
 * The render plan for one op's parameters, in registry order but for its lead setting. A group sits where its first
 * member was; its other members are consumed.
 */
export function planCustomControls(opType: string, listed: readonly ParamSpec[]): CustomControlItem[] {
  const lead = Object.hasOwn(LEAD_PARAMS, opType) ? listed.find(spec => spec.name === LEAD_PARAMS[opType]) : undefined;
  const params = lead ? [lead, ...listed.filter(spec => spec !== lead)] : listed;
  const byName = new Map<string, ParamSpec>(params.map(spec => [spec.name, spec]));
  const slider = (name: string): ScalarSlider | undefined => {
    const spec = byName.get(name);
    return isScalarSlider(spec) ? spec : undefined;
  };
  /** First-member name -> group item; every other member name is consumed. */
  const groups = new Map<string, CustomControlItem>();
  const consumed = new Set<string>();
  const claim = (anchor: string, item: CustomControlItem, names: string[]) => {
    if (names.some(name => consumed.has(name) || groups.has(name))) return;
    groups.set(anchor, item);
    for (const name of names) consumed.add(name);
  };
  const firstOf = (names: string[]) => names.map(name => params.findIndex(spec => spec.name === name)).sort((a, b) => a - b)[0]!;
  const anchorOf = (names: string[]) => params[firstOf(names)]!.name;

  for (const [xName, yName] of POINT_PAIRS) {
    const x = slider(xName); const y = slider(yName);
    const label = x && y ? pairLabel(x, y) : null;
    if (x && y && label) claim(anchorOf([xName, yName]), { id: xName + '+' + yName, control: 'point', label, x, y }, [xName, yName]);
  }
  const temperature = slider('temperature'); const tint = slider('tint');
  if (temperature && tint) claim(anchorOf(['temperature', 'tint']), { id: 'temperature+tint', control: 'whiteBalance', temperature, tint }, ['temperature', 'tint']);

  const cells = {} as Record<ChannelMixerCell, ScalarSlider>;
  if (CHANNEL_MIXER_CELLS.every(cell => { const spec = slider(cell); if (spec) cells[cell] = spec; return spec !== undefined; })
    && CHANNEL_MIXER_CELLS.every(cell => sameRange(cells[cell], cells.rr))) {
    claim(anchorOf([...CHANNEL_MIXER_CELLS]), { id: 'mixer', control: 'mixer', label: 'Channel mixer', cells }, [...CHANNEL_MIXER_CELLS]);
  }

  const amplitude = slider('amplitude'); const wavelength = slider('wavelength');
  if (amplitude && wavelength) {
    const phase = slider('phase') ?? null;
    // Phase keeps its own slider: the scope only drifts with it, it does not edit it.
    claim(anchorOf(['amplitude', 'wavelength']), { id: 'amplitude+wavelength', control: 'waveScope', amplitude, wavelength, phase }, ['amplitude', 'wavelength']);
  }

  for (const base of SIZE_PAIR_BASES) {
    const xName = base + 'X'; const yName = base + 'Y';
    const x = slider(xName); const y = slider(yName);
    if (!x || !y || !sameRange(x, y)) continue;
    const plain = pairLabel(x, y);
    const directional = plain ? null : directionalPair(x, y);
    const names = plain ? { label: plain, xLabel: 'X', yLabel: 'Y' } : directional;
    if (names) claim(anchorOf([xName, yName]), { id: xName + '+' + yName, control: 'sizePair', ...names, x, y }, [xName, yName]);
  }

  const plan: CustomControlItem[] = [];
  for (const spec of params) {
    const group = groups.get(spec.name);
    if (group) { plan.push(group); continue; }
    if (consumed.has(spec.name)) continue;
    if (isHueRangeSpec(spec)) plan.push({ id: spec.name + ':ring', control: 'hueRing', spec });
    plan.push(singleControl(opType, spec) ?? { id: spec.name, control: 'plain', spec });
  }
  return plan;
}

const thresholdTrackOps = new Map<string, boolean>();

/** Whether the op's plan draws a histogram threshold track, so the inspector knows to sample the photo for it. */
export function opUsesThresholdTrack(type: string): boolean {
  let uses = thresholdTrackOps.get(type);
  if (uses === undefined) {
    uses = hasOp(type) && planCustomControls(type, getOpDefinition(type).params).some(item => item.control === 'threshold');
    thresholdTrackOps.set(type, uses);
  }
  return uses;
}
