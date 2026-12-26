/**
 * How the photo's tones answer to a light. All of it runs on the light's own layer, on whatever lies below at that moment.
 *
 * Every channel gets the light's gain and rounds off toward white the way film does, so nothing burns out however many
 * lights meet. The layer's blend range then holds the light back where the photo is black or already bright.
 */
import { createNewAdjustmentNode, identityCurve } from '@/engine/ops/registry';
import { linearToSrgb, srgbToLinear } from '@/lib/color/color';
import type { AddedLightLamp } from '@/model/AddedLight';
import type { AdjustmentNode, CurveControlPoint } from '@/model/AdjustmentNode';
import { OPEN_BLEND_IF_RANGE, type BlendIf } from '@/model/Layer';

/** What a light at 100% adds where it is brightest, in stops. */
const MOST_STOPS = 2.4;
/** 1 rounds off like film. A little more keeps skin and painted walls from going pale under a strong light. */
const ROUND_OFF = 1.2;
/** Strength of color given back for each stop, because rounding off takes some of it. */
const COLOR_PER_STOP = 0.08;
/** Red, green and blue of a light at its warmest and at its coolest, each as bright as a white light. */
const WARMEST = [1.56, 0.89, 0.5] as const;
const COOLEST = [0.72, 1.02, 1.59] as const;
/** Where the curves have their points, 0 to 255. */
const CURVE_PLACES = [0, 8, 16, 32, 48, 64, 96, 128, 160, 192, 224, 255] as const;

/** Less and less light from middle tones up to white, and none on black. */
export const LIT_TONES: BlendIf = {
  channel: 'gray',
  thisLayer: OPEN_BLEND_IF_RANGE,
  underlying: { blackFull: 0, blackFade: 24, whiteFade: 112, whiteFull: 255 },
};

function litCurve(gain: number): CurveControlPoint[] {
  return CURVE_PLACES.map((place) => {
    const tone = srgbToLinear(place / 255);
    const lit = (tone * (1 + gain)) / (1 + gain * tone ** ROUND_OFF);
    return { id: `light-${place}`, x: place / 255, y: Math.min(1, linearToSrgb(Math.min(1, lit))) };
  });
}

/** The adjustments of one light's layer, in order. None for a light at 0%. */
export function lightEffects(lamp: AddedLightLamp): AdjustmentNode[] {
  if (lamp.strength <= 0) return [];
  const stops = MOST_STOPS * (lamp.strength / 100) ** 0.9;
  const gain = 2 ** stops - 1;
  const end = lamp.warmth >= 0 ? WARMEST : COOLEST;
  const share = Math.abs(lamp.warmth) / 100;
  const [red, green, blue] = end.map((channel) => litCurve(gain * (1 + (channel - 1) * share)));

  const color = createNewAdjustmentNode('vibrance');
  color.params = { ...color.params, vibrance: 0, saturation: Math.round(COLOR_PER_STOP * stops * 1000) / 1000 };
  const tones = createNewAdjustmentNode('curves');
  tones.params = {
    ...tones.params,
    space: 'perceptual',
    curves: { value: identityCurve(), red: red!, green: green!, blue: blue!, alpha: identityCurve() },
  };
  return [color, tones];
}
