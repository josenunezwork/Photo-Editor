import { srgbToLinearChannel } from '@/lib/color/color';
import type { ColorImage } from '@/lib/matchColor';
import type { CubeLut3D } from '@/lib/pixelOps/lutCube';

type Rgb = readonly [number, number, number];

/** The share of a sample that shows nothing: a cut-out has much of it, a photo little or none. */
const CUT_OUT_SEE_THROUGH = 0.05;
/** The lightest part of a scene, by which its light is known: the darker rest shows the paint on its walls. */
const LIGHTEST = 0.02;
/** Light this bright on the lightest part leaves a product as it was photographed; the darkest scene still shows it. */
const FULL_LIGHT = 0.8;
const DIMMEST = 0.35;
/** As warm, or as cool, as light may make a white thing: linear red over blue. */
const WARMEST = 1.9;
/** How colored the lightest part may be to pass for light on something pale, and from where on it is surely paint. */
const PALE = 0.62;
const PAINT = 0.85;

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const limited = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Whether the sample is of something cut out, to be placed in a scene. */
export function isCutOut({ data }: ColorImage): boolean {
  let seen = 0;
  for (let at = 3; at < data.length; at += 4) seen += data[at]!;
  return seen / 255 < (data.length / 4) * (1 - CUT_OUT_SEE_THROUGH);
}

/**
 * What the scene's light does to a white thing placed in it: linear gains, none above 1. Where even the lightest part
 * is strongly colored, paint cannot be told from light, and the product is changed the less.
 */
export function sceneLight({ data }: ColorImage): Rgb {
  const lumas = new Float32Array(data.length / 4).fill(-1);
  let count = 0;
  for (let at = 0; at < data.length; at += 4) {
    if (data[at + 3]! < 128) continue;
    const [r, g, b] = [LINEAR[data[at]!]!, LINEAR[data[at + 1]!]!, LINEAR[data[at + 2]!]!];
    // A lamp or a window that burned out has lost its color.
    if (Math.min(r, g, b) > 0.96) continue;
    lumas[at / 4] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    count += 1;
  }
  if (count === 0) return [1, 1, 1];
  const from = lumas.slice().sort()[lumas.length - Math.max(1, Math.round(count * LIGHTEST))]!;
  const sums: [number, number, number] = [0, 0, 0];
  let colored = 0;
  let lightest = 0;
  for (let index = 0; index < lumas.length; index += 1) {
    if (lumas[index]! < from) continue;
    const [r, g, b] = [LINEAR[data[index * 4]!]!, LINEAR[data[index * 4 + 1]!]!, LINEAR[data[index * 4 + 2]!]!];
    sums[0] += r; sums[1] += g; sums[2] += b;
    colored += 1 - Math.min(r, g, b) / Math.max(1e-4, r, g, b);
    lightest += 1;
  }
  colored /= lightest;
  const trust = limited((PAINT - colored) / (PAINT - PALE), 0, 1);
  // Light runs from warm to cool; a tint across that line is paint, so only red over blue is taken from the scene.
  const warmth = limited(Math.max(1e-4, sums[0]) / Math.max(1e-4, sums[2]), 1 / WARMEST, WARMEST);
  const tint: Rgb = [Math.sqrt(warmth), 1, 1 / Math.sqrt(warmth)];
  const level = limited((from / FULL_LIGHT) ** 0.6, DIMMEST, 1);
  const strongest = Math.max(...tint);
  return tint.map(value => 1 + trust * ((value / strongest) * level - 1)) as [number, number, number];
}

/** A look that puts a cut-out in the scene's light: whites take its warmth, and every color stays its own. */
export function createSceneLightCube(scene: ColorImage, title: string): CubeLut3D {
  const gains = sceneLight(scene);
  // Red changes fastest. Two steps are exact: the look only multiplies.
  const data = Float32Array.from({ length: 24 }, (_, at) => ((Math.floor(at / 3) >> (at % 3)) & 1) * gains[at % 3]!);
  return { title, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data };
}
