import type { ReadbackPixels } from '@/engine/Compositor';
import { defaultCurveMap } from '@/engine/ops/registry';
import { newNodeForPhoto } from '@/lib/effect/patternSize';
import type { AdjustmentOpType, AdjustmentParamValue, CurveControlPoint } from '@/model/AdjustmentNode';
import { replaceLayers, type Document } from '@/model/Document';
import { createAdjustmentLayer, createId, DEFAULT_BLEND_IF, OPEN_BLEND_IF_RANGE, type BlendIf, type Layer } from '@/model/Layer';

import { CHOOSE_BY_EYE_COPY as COPY } from './chooseByEyeCopy';

export type Axis = 'light' | 'warmth' | 'color' | 'contrast';
/** How many steps the photo has gone on each axis. Below zero: darker, cooler, less color, softer. */
export type Choice = Readonly<Record<Axis, number>>;
export const UNCHANGED: Choice = { light: 0, warmth: 0, color: 0, contrast: 0 };

export type WayId = keyof typeof COPY.ways;
export interface Way { readonly id: WayId; readonly axis: Axis; readonly sign: 1 | -1 }
/** Less of something stands left of the photo, more of it right, each across from its opposite. */
export const LESS: readonly Way[] = [
  { id: 'darker', axis: 'light', sign: -1 }, { id: 'cooler', axis: 'warmth', sign: -1 },
  { id: 'lessColor', axis: 'color', sign: -1 }, { id: 'softer', axis: 'contrast', sign: -1 },
];
export const MORE: readonly Way[] = [
  { id: 'lighter', axis: 'light', sign: 1 }, { id: 'warmer', axis: 'warmth', sign: 1 },
  { id: 'moreColor', axis: 'color', sign: 1 }, { id: 'moreContrast', axis: 'contrast', sign: 1 },
];

/** What a step moves. More and less color are two: one spares strong colors, the other takes from all alike. */
type Kind = 'light' | 'warmth' | 'contrast' | 'moreColor' | 'lessColor';
/** What suits this photo. */
export interface Steps {
  /** The tone in the middle of the photo. Contrast turns about it. */
  readonly middle: number;
  readonly hasColor: boolean;
  /** One whole step: enough to see at a glance, on a dark, a pale and a gray photo alike. */
  readonly size: Readonly<Record<Kind, number>>;
  /** As far as it goes. */
  readonly most: Readonly<Record<Kind, number>>;
  /** From this tone up a warmer or cooler light lets go, so that white stays white. */
  readonly whiteFrom: number;
}

const between = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));

/** The colors of skin, from the palest to the darkest: from red to yellow, and neither gray nor glowing. */
const isLikeSkin = (red: number, green: number, blue: number): boolean => {
  const range = red - blue, turn = (green - blue) / range;
  return red > green && green >= blue && red > 50 && range > red * 0.15 && range < red * 0.7 && turn > 0.1 && turn < 0.67;
};

/** Fits the steps to the photo, from a small picture of it. */
export function stepsFor({ data, height, width }: ReadbackPixels): Steps {
  const tones = new Uint32Array(256);
  let paper = 0, seen = 0, level = 0, color = 0, pale = 0, skin = 0;
  for (let from = 0; from < width * height * 4; from += 4) {
    const red = data[from]!, green = data[from + 1]!, blue = data[from + 2]!;
    const high = Math.max(red, green, blue), low = Math.min(red, green, blue);
    // White paper and plain black do not move, so they say nothing about how large a step has to be.
    if (data[from + 3]! < 128 || high <= 8) continue;
    if (low >= 244) { paper += 1; continue; }
    const share = (high - low) / 255;
    seen += 1;
    level += high / 255;
    color += share;
    pale += share * (1 - share);
    if (isLikeSkin(red, green, blue)) skin += 1;
    tones[Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue)]! += 1;
  }
  let median = 0;
  for (let passed = tones[0]!; passed * 2 < seen && median < 255; passed += tones[median]!) median += 1;
  let spread = 0;
  for (let tone = 0; tone < 256; tone += 1) spread += (Math.abs(tone - median) / 255) * tones[tone]!;
  const count = Math.max(1, seen), middle = between(0.15, median / 255, 0.75);
  // A face turns orange long before a landscape does.
  const face = Math.min(1, skin / count / 0.2);
  const most = { light: 1.5, contrast: 0.8, warmth: 0.5 - 0.25 * face, moreColor: 0.8 - 0.4 * face, lessColor: 1 };
  /** At least two steps fit on every way. */
  const fitted = (kind: Kind, least: number, moved: number, by: number) => between(least, moved / Math.max(0.01, by / count), most[kind] / 2);
  return {
    middle, most,
    hasColor: color / count > 0.012,
    // The shadow of a thing on white paper needs a long way to lose the tint, a bright sky a short one.
    whiteFrom: paper > seen / 3 ? 225 : 246,
    size: {
      light: Math.log(((middle + 0.06) * (1 - middle)) / (middle * (0.94 - middle))),
      contrast: fitted('contrast', 0.15, 0.055, spread),
      warmth: fitted('warmth', 0.12, 0.113, level),
      moreColor: fitted('moreColor', 0.15, 0.03, pale),
      lessColor: fitted('lessColor', 0.25, 0.03, color),
    },
  };
}

const kindOf = (axis: Axis, taken: number): Kind => (axis !== 'color' ? axis : taken < 0 ? 'lessColor' : 'moreColor');
/** Where an axis stands, in its own unit. */
const reached = (axis: Axis, choice: Choice, { size }: Steps): number => choice[axis] * size[kindOf(axis, choice[axis])];

/** The choice one step further, or null where the way ends. */
export function stepped(choice: Choice, { axis, sign }: Way, step: number, steps: Steps): Choice | null {
  const next = { ...choice, [axis]: choice[axis] + sign * step }, isTooFar = Math.abs(reached(axis, next, steps)) > steps.most[kindOf(axis, next[axis])] + 1e-9;
  return isTooFar || (axis === 'color' && !steps.hasColor) ? null : next;
}

const CURVE_AT = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1];

/** Black stays black and white stays white, and the tones next to them stay apart, however often a version is chosen. */
export function curveFor(choice: Choice, steps: Steps): CurveControlPoint[] {
  const lift = Math.exp(reached('light', choice, steps)), contrast = reached('contrast', choice, steps);
  const lit = (tone: number) => (tone * lift) / (1 + (lift - 1) * tone), middle = lit(steps.middle);
  const bent = (tone: number) => (tone < middle ? tone ** 2 / middle : 1 - (1 - tone) ** 2 / (1 - middle));
  return CURVE_AT.map((x, index) => ({ id: `tone-${String(index)}`, x, y: lit(x) + contrast * (bent(lit(x)) - lit(x)) }));
}

const nameOf = (choice: Choice, axes: readonly Axis[]): string => {
  const words = axes.flatMap((axis) => [...LESS, ...MORE].filter((way) => way.axis === axis && way.sign * choice[axis] > 0).map(({ id }) => COPY.ways[id]));
  return words.map((word, index) => (index ? word.toLowerCase() : word)).join(', ');
};

/** The choice as at most three ordinary adjustment layers, named after what they do. */
export function layersFor(document: Document, choice: Choice, steps: Steps, idOf: (type: string) => string = () => createId('adjustment')): Layer[] {
  const { height, width } = document;
  const layer = (type: AdjustmentOpType, axes: readonly Axis[], params: Record<string, AdjustmentParamValue>, blendIf?: BlendIf): Layer[] => {
    if (axes.every((axis) => choice[axis] === 0)) return [];
    const id = idOf(type), node = newNodeForPhoto(type, document);
    return [createAdjustmentLayer({ id, name: nameOf(choice, axes), width, height, blendIf, effects: [{ ...node, id: `${id}-node`, params: { ...node.params, ...params } }] })];
  };
  const color = reached('color', choice, steps);
  return [
    ...layer('curves', ['light', 'contrast'], { curves: { ...defaultCurveMap(), value: curveFor(choice, steps) } }),
    ...layer('color-temperature', ['warmth'], { temperature: reached('warmth', choice, steps) },
      { ...DEFAULT_BLEND_IF, underlying: { ...OPEN_BLEND_IF_RANGE, whiteFade: steps.whiteFrom, whiteFull: 253 } }),
    ...layer('vibrance', ['color'], { saturation: Math.min(0, color), vibrance: Math.max(0, color) }),
  ];
}

export function documentWith(document: Document, layers: readonly Layer[]): Document {
  return layers.length > 0 ? replaceLayers(document, [...document.layers, ...layers], layers.at(-1)!.id) : document;
}
