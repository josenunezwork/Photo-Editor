/**
 * The adjustments of a Photoshop file that come out here as they do there, each as the effects of one adjustment layer. A kind
 * is listed only when its formula is the same or can be matched: Hue/Saturation, Vibrance, Color Balance and the others have
 * one of ours with the same name and another result, so they stay left out and the person is told.
 */
import type { AdjustmentLayer, ChannelMixerAdjustment, ChannelMixerChannel, CurvesAdjustment, CurvesAdjustmentChannel, LevelsAdjustment, LevelsAdjustmentChannel } from 'ag-psd';

import { bakeCurve } from '@/engine/ops/curveMath';
import { createAdjustmentNode, defaultCurveMap, defaultLevelsChannel, defaultLevelsMap } from '@/engine/ops/registry';
import type { AdjustmentNode, AdjustmentOpType, AdjustmentParamValue, CurveControlPoint, LevelsChannelState } from '@/model/AdjustmentNode';

/** What each of the three channels becomes at each of the 256 values, or null when they are mixed with each other. */
type ChannelValues = readonly (readonly number[])[] | null;
type Made = { readonly effects: AdjustmentNode[]; readonly values: ChannelValues; readonly reason?: never } | { readonly effects?: never; readonly reason: string };

export type AdjustmentEffects = {
  readonly effects: AdjustmentNode[];
  /** The layer's own, or 1 when it was worked into the effects. */
  readonly opacity: number;
  /** Half covered by a mask, the change looks otherwise than in Photoshop. */
  readonly differsUnderSoftMask: boolean;
  readonly reason?: never;
} | { readonly effects?: never; readonly reason: string };

const EACH_VALUE = Array.from({ length: 256 }, (_, value) => value);
const clampByte = (value: number): number => Math.min(255, Math.max(0, value));

function node(type: AdjustmentOpType, params: Record<string, AdjustmentParamValue> = {}): AdjustmentNode {
  const made = createAdjustmentNode(type);
  return { ...made, params: { ...made.params, ...params } };
}

function levelsChannel(channel: LevelsAdjustmentChannel | undefined): LevelsChannelState | null {
  if (!channel) return defaultLevelsChannel();
  const { highlightInput, highlightOutput, midtoneInput, shadowInput, shadowOutput } = channel;
  if (![highlightInput, highlightOutput, midtoneInput, shadowInput, shadowOutput].every(Number.isFinite)
    || shadowInput < 0 || highlightInput > 255 || shadowInput >= highlightInput
    || shadowOutput < 0 || highlightOutput > 255 || shadowOutput > highlightOutput || midtoneInput < 0.1 || midtoneInput > 10) return null;
  return {
    ...defaultLevelsChannel(), lowInput: shadowInput / 255, highInput: highlightInput / 255, gamma: midtoneInput,
    lowOutput: shadowOutput / 255, highOutput: highlightOutput / 255,
  };
}

const throughLevels = ({ gamma, highInput, highOutput, lowInput, lowOutput }: LevelsChannelState) => (value: number): number => (
  255 * (lowOutput + (highOutput - lowOutput) * Math.min(1, Math.max(0, (value / 255 - lowInput) / (highInput - lowInput))) ** (1 / gamma))
);

function levels({ blue, green, red, rgb }: LevelsAdjustment): Made {
  const value = levelsChannel(rgb), r = levelsChannel(red), g = levelsChannel(green), b = levelsChannel(blue);
  if (!value || !r || !g || !b) return { reason: 'its values are outside the supported range' };
  return {
    effects: [node('levels', { levels: { ...defaultLevelsMap(), value, red: r, green: g, blue: b }, space: 'perceptual' })],
    values: [r, g, b].map((channel) => EACH_VALUE.map(throughLevels(channel)).map(throughLevels(value))),
  };
}

/** The curve Photoshop draws through its points, a natural cubic spline that stays level outside them, at each of the 256 values. */
function photoshopCurve(points: CurvesAdjustmentChannel): number[] {
  const last = points.length - 1;
  const width = (at: number) => points[at + 1]!.input - points[at]!.input;
  const rise = (at: number) => (points[at + 1]!.output - points[at]!.output) / width(at);
  // Second derivatives, zero at both ends (Thomas algorithm).
  const bend = points.map(() => 0), upper = points.map(() => 0);
  for (let at = 1; at < last; at += 1) {
    const pivot = 2 * (width(at - 1) + width(at)) - width(at - 1) * upper[at - 1]!;
    upper[at] = width(at) / pivot;
    bend[at] = (6 * (rise(at) - rise(at - 1)) - width(at - 1) * bend[at - 1]!) / pivot;
  }
  for (let at = last - 1; at > 0; at -= 1) bend[at] = bend[at]! - upper[at]! * bend[at + 1]!;
  return EACH_VALUE.map((x) => {
    if (x <= points[0]!.input) return points[0]!.output;
    if (x >= points[last]!.input) return points[last]!.output;
    const at = points.findIndex(({ input }) => input > x) - 1;
    const h = width(at), a = (points[at + 1]!.input - x) / h, b = 1 - a;
    const y = a * points[at]!.output + b * points[at + 1]!.output + ((a ** 3 - a) * bend[at]! + (b ** 3 - b) * bend[at + 1]!) * h * h / 6;
    return clampByte(y);
  });
}

const CURVE_TOLERANCE = 0.75;
const MOST_CURVE_POINTS = 48;

/** Our curve bends otherwise between its points, so it gets more of them, each where it is furthest off, until it lies on `wanted`. */
function curveThrough(wanted: readonly number[], inputs: readonly number[]): CurveControlPoint[] | null {
  const placed = new Set(inputs);
  while (placed.size <= MOST_CURVE_POINTS) {
    const curve = [...placed].sort((a, b) => a - b).map((x): CurveControlPoint => ({ id: `curve-point-${x.toString()}`, x: x / 255, y: wanted[x]! / 255 }));
    const drawn = bakeCurve(curve);
    const off = wanted.map((value, x) => Math.abs(drawn[x]! * 255 - value));
    const most = Math.max(...off);
    if (most <= CURVE_TOLERANCE) return curve;
    const worst = off.indexOf(most);
    if (worst < 0 || placed.has(worst)) return null;
    placed.add(worst);
  }
  return null;
}

const isCurveUsable = (points: CurvesAdjustmentChannel): boolean => points.length >= 2 && points.every(({ input, output }, at) => (
  Number.isInteger(input) && input >= 0 && input <= 255 && output >= 0 && output <= 255 && (at === 0 || input > points[at - 1]!.input)
));

function curves({ blue, green, red, rgb }: CurvesAdjustment): Made {
  const channels = [rgb, red, green, blue].map((points) => (points?.length ? points : [{ input: 0, output: 0 }, { input: 255, output: 255 }]));
  if (!channels.every(isCurveUsable)) return { reason: 'its curve has points this editor cannot read' };
  const wanted = channels.map(photoshopCurve);
  const [value, r, g, b] = channels.map((points, at) => curveThrough(wanted[at]!, points.map(({ input }) => input)));
  if (!value || !r || !g || !b) return { reason: 'its curve cannot be drawn closely enough' };
  return {
    effects: [node('curves', { curves: { ...defaultCurveMap(), value, red: r, green: g, blue: b }, space: 'perceptual' })],
    values: wanted.slice(1).map((channel) => channel.map((before) => wanted[0]![Math.round(before)]!)),
  };
}

const isMixerUsable = (row: ChannelMixerChannel | undefined): row is ChannelMixerChannel => (
  row !== undefined && [row.red, row.green, row.blue].every((share) => Math.abs(share) <= 200)
);

function channelMixer({ blue, gray, green, monochrome, red }: ChannelMixerAdjustment, opacity: number): Made {
  const rows = monochrome ? [gray, gray, gray] : [red, green, blue];
  if (!rows.every(isMixerUsable)) return { reason: 'its values are outside the supported range' };
  if (rows.some(({ constant }) => constant !== 0)) return { reason: 'it adds a constant' };
  const shares = rows.map((row) => [row.red / 100, row.green / 100, row.blue / 100]);
  // Mixed with the picture before it is cut off at black and white, a stronger row would come out otherwise.
  if (opacity < 1 && shares.some((row) => row.some((share) => share < 0) || row[0]! + row[1]! + row[2]! > 1.001)) {
    return { reason: 'it is see-through and can go beyond black or white' };
  }
  const names = [['rr', 'rg', 'rb'], ['gr', 'gg', 'gb'], ['br', 'bg', 'bb']];
  const params = Object.fromEntries(names.flatMap((row, to) => row.map((name, from) => [name, shares[to]![from]! * opacity + (to === from ? 1 - opacity : 0)])));
  return { effects: [node('channel-mixer', { ...params, monochrome: monochrome === true && opacity >= 1 })], values: null };
}

/**
 * Photoshop cuts the 256 values into equal parts, ours rounds to the nearest step, so its first and last part are half as wide.
 * Levels before it stretch the values until the parts agree; the small extra keeps a value that starts a part from falling below it.
 */
function posterize(count: number): Made {
  if (!Number.isInteger(count) || count < 2 || count > 65) return { reason: 'it has too many levels' };
  const start = (128 - 0.5) / count;
  const stretched = { ...defaultLevelsMap(), value: { ...defaultLevelsChannel(), lowInput: start / 255, highInput: (start + 256 * (count - 1) / count) / 255 } };
  return { effects: [node('levels', { levels: stretched, space: 'perceptual' }), node('posterize', { levels: count - 1 })],
    values: [0, 1, 2].map(() => EACH_VALUE.map((value) => Math.floor(value * count / 256) * 255 / (count - 1))) };
}

function make(adjustment: AdjustmentLayer, opacity: number): Made | null {
  switch (adjustment.type) {
    case 'levels': return levels(adjustment);
    case 'curves': return curves(adjustment);
    case 'channel mixer': return channelMixer(adjustment, opacity);
    case 'invert': return { effects: [node('invert-perceptual')], values: [0, 1, 2].map(() => EACH_VALUE.map((value) => 255 - value)) };
    case 'posterize': return posterize(adjustment.levels ?? 4);
    default: return null;
  }
}

const toLight = (value: number): number => (value <= 0.04045 * 255 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
const fromLight = (light: number): number => 255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);

/** Our adjustment layers are mixed with the picture in linear light, Photoshop's in the picture's own values. */
function isMixedAlike(values: NonNullable<ChannelValues>, opacity: number): boolean {
  return values.every((channel) => {
    const off = channel.map((after, before) => Math.abs(
      fromLight(toLight(before) * (1 - opacity) + toLight(after) * opacity) - (before * (1 - opacity) + after * opacity),
    ));
    return off.reduce((sum, value) => sum + value, 0) / off.length <= 1;
  });
}

/** Null for a kind that has no counterpart here. */
export function photoshopAdjustmentEffects(adjustment: AdjustmentLayer, opacity: number): AdjustmentEffects | null {
  const made = make(adjustment, opacity);
  if (!made?.effects) return made;
  const { effects, values } = made;
  if (!values) return { effects, opacity: 1, differsUnderSoftMask: true };
  const differsUnderSoftMask = !isMixedAlike(values, 0.5);
  if (isMixedAlike(values, opacity)) return { effects, opacity, differsUnderSoftMask };
  // Mixed into a curve instead, which any change of single channels can be.
  const mixed = values.map((channel) => channel.map((after, before) => before * (1 - opacity) + after * opacity));
  const [red, green, blue] = mixed.map((channel) => curveThrough(channel, [0, 255]));
  if (!red || !green || !blue) return { reason: 'it is see-through and cannot be mixed as in Photoshop' };
  const isSame = mixed.every((channel) => channel.every((value, at) => value === mixed[0]![at]));
  const curve = isSame ? { ...defaultCurveMap(), value: red } : { ...defaultCurveMap(), red, green, blue };
  return { effects: [node('curves', { curves: curve, space: 'perceptual' })], opacity: 1, differsUnderSoftMask };
}
