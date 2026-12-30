import { deltaE2000Lab, srgb8ToLab, type CieLab } from '@/lib/marketplace/color';
import type { Box, Case, Point } from './lightCases';

export type Picture = Readonly<{ width: number; height: number; data: Uint8Array }>;
export interface Distance {
  readonly apart: number;
  readonly light: number;
  readonly darks: number;
  readonly middle: number;
  readonly lights: number;
  readonly white: number;
  readonly gray: number;
  readonly colorful: number;
  readonly tint: number;
  readonly skinColor: number | null;
  readonly skinLight: number | null;
}

const STEP = 4;
export type Patches = Readonly<{ across: number; down: number; labs: readonly CieLab[] }>;
export function patches(picture: Picture): Patches {
  const across = Math.floor(picture.width / STEP), down = Math.floor(picture.height / STEP), labs: CieLab[] = [];
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < STEP; j += 1) for (let i = 0; i < STEP; i += 1) {
      const at = ((y * STEP + j) * picture.width + x * STEP + i) * 4;
      r += picture.data[at]!; g += picture.data[at + 1]!; b += picture.data[at + 2]!;
    }
    labs.push(srgb8ToLab(r / STEP ** 2, g / STEP ** 2, b / STEP ** 2));
  }
  return { across, down, labs };
}
const mean = (values: readonly number[]): number => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
const middleOf = (values: number[]): number => values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const inBox = ([left, top, right, bottom]: Box, [x, y]: Point): boolean => x >= left && x <= right && y >= top && y <= bottom;
function insideOutline(outline: readonly Point[], [x, y]: Point): boolean {
  return outline.reduce((inside, [ax, ay], i) => { const [bx, by] = outline[(i + 1) % outline.length]!; return (ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax ? !inside : inside; }, false);
}
function nearOutline(outline: readonly Point[], [x, y]: Point): boolean {
  return outline.some(([ax, ay], i) => {
    const [bx, by] = outline[(i + 1) % outline.length]!, dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy) < 0.025;
  });
}

export function distance(one: Case, was: Picture, now: Picture, known: Patches = patches(was)): Distance {
  if (was.width !== now.width || was.height !== now.height) throw new Error(`${one.photo}: ${was.width}x${was.height} against ${now.width}x${now.height}`);
  const { across, down, labs: truth } = known, { labs } = patches(now);
  const apart: number[] = [], light: number[] = [], tones: [number[], number[], number[]] = [[], [], []];
  const grayA: number[] = [], grayB: number[] = [], tintA: number[] = [], tintB: number[] = [], skinA: number[] = [], skinB: number[] = [], skinLight: number[] = [], white: number[] = [];
  let color = 0, colorWas = 0;
  truth.forEach((t, i) => {
    const place: Point = [(i % across + 0.5) / across, (Math.floor(i / across) + 0.5) / down], n = labs[i]!;
    if (one.damage.backlit && nearOutline(one.damage.backlit.outline, place)) return;
    const da = n.a - t.a, db = n.b - t.b, dl = n.l - t.l;
    apart.push(deltaE2000Lab(t, n)); light.push(dl); tintA.push(da); tintB.push(db);
    tones[t.l < 35 ? 0 : t.l < 70 ? 1 : 2].push(dl);
    if (t.l > 98.5) white.push(dl);
    if (Math.hypot(t.a, t.b) < 6 && t.l > 15 && t.l < 97) { grayA.push(da); grayB.push(db); }
    color += Math.hypot(n.a, n.b); colorWas += Math.hypot(t.a, t.b);
    if (one.damage.backlit ? insideOutline(one.damage.backlit.outline, place) : one.face && inBox(one.face, place)) { skinA.push(da); skinB.push(db); skinLight.push(dl); }
  });
  const [darks, middle, lights] = tones.map(part => part.length >= apart.length * 0.04 ? mean(part) : 0) as [number, number, number];
  const few = apart.length * 0.02;
  return {
    apart: middleOf(apart), light: mean(light), darks, middle, lights, white: white.length >= few ? mean(white) : 0,
    gray: grayA.length >= few ? Math.hypot(mean(grayA), mean(grayB)) : 0,
    colorful: (color / apart.length + 3) / (colorWas / apart.length + 3),
    tint: Math.hypot(mean(tintA), mean(tintB)),
    skinColor: skinA.length ? Math.hypot(mean(skinA), mean(skinB)) : null, skinLight: skinLight.length ? mean(skinLight) : null,
  };
}

const MENDED = { light: 8, tones: 11, gray: 4, tint: 5.5, skinColor: 7, skinLight: 9, dull: 0.78, gaudy: 1.25 };
const LEFT_ALONE = { light: 4.5, tones: 7, gray: 2, tint: 2.5, skinColor: 4, skinLight: 5, dull: 0.9, gaudy: 1.15 };
export function strain(one: Case, d: Distance): number {
  const bar = one.kind === 'nothing wrong' ? LEFT_ALONE : MENDED;
  const shares = [d.gray / bar.gray, d.tint / bar.tint, (d.skinColor ?? 0) / bar.skinColor, (d.skinLight ?? 0) / bar.skinLight, d.light / bar.light,
    ...[d.darks, d.middle, d.lights].map(tone => tone / bar.tones), d.colorful < 1 ? (1 - d.colorful) / (1 - bar.dull) : (d.colorful - 1) / (bar.gaudy - 1)];
  return shares.reduce((sum, share) => sum + Math.abs(share) ** 6, 0) ** (1 / 6);
}
const GRAY_PAPER = -1.5, SEEN = 0.25;
export function complaint(one: Case, d: Distance, before?: Distance): string | null {
  const bar = one.kind === 'nothing wrong' ? LEFT_ALONE : MENDED;
  const { light, darks, middle, lights } = d;
  if (one.kind === 'still too bright') {
    if (d.white < GRAY_PAPER) return 'the white is gray';
    if (before && light > before.light * (1 - SEEN)) return 'still too bright';
  }
  if (d.gray > bar.gray || d.tint > bar.tint) return 'a tint';
  if ((d.skinColor ?? 0) > bar.skinColor) return one.face ? 'the skin has a wrong color' : 'a tint';
  if (light < -bar.light || (d.skinLight ?? 0) < -bar.skinLight) return 'too dark';
  if (light > bar.light || (d.skinLight ?? 0) > bar.skinLight) return 'too light';
  if (darks > bar.tones) return 'the darks are gray';
  if (lights < -bar.tones) return 'the lights are gray';
  if (Math.max(Math.abs(darks), Math.abs(middle), Math.abs(lights)) > bar.tones) return 'hard contrast';
  if (d.colorful < bar.dull) return 'dull colors';
  if (d.colorful > bar.gaudy) return 'gaudy colors';
  return null;
}
