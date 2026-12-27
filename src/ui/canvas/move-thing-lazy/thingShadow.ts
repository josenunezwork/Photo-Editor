import { detectAttachedObjectShadow } from '@/lib/automation/generalImage/objectShadowGrounding';
import { linearLuma709 } from '@/lib/color/color';
import { dilate, erode } from '@/lib/marketplace/morphology';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { enlargeMask, ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import { LINEAR } from '@/ui/canvas/put-behind-lazy/inFrontEdge';
import type { CutThing, PhotoPixels } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

/** Of the small picture's pixels: over how many a shadow's edge goes over into the ground. */
export const FAINT = 14;
/** Of its pixels: over how many the grain is evened out, how wide a gap in a shadow is closed, and how far it is followed on plain ground. */
const SOFT = 4, GAP = 40, REACH = 256;
/** Ground is plain where four of five steps so many pixels wide change its light by no more than this share. */
const STEP = 2, PLAIN = 0.07;
/** In a `MayBeShadow`: where a shadow was found, its edge and the gaps in it, and where it is followed on. */
const FOUND = 3, EDGE = 2, ON = 1;
/** Fewest pixels that are looked at as a shadow. */
const LEAST = 32;
/** Most of the light that a shadow leaves the ground: where it ends, and on the mean over all of it; and by how much that may differ from one color to another. */
const LEFT = 0.92, MEAN = 0.8, TINT = 0.2;
/** Where so much of the light is left, it is as light as the ground; share of a shadow that must be darker. */
const LIT = 0.97, DARKER = 0.85;
/** The ground under a shadow is even: its darkest fifth has at least this share of the light of its lightest. On a rock or a towel dark places are no shadow. */
const EVEN = 0.6;
/** Where a shadow ends it takes no more light than this, on all but this share of its outline; a sharper end is a cut one. It is as strong at one place as close by, but for this much on the mean. */
const ENDS = 0.14, CUT = 0.12, BLOTCHY = 0.02;

const lightAt = (data: Uint8Array | Uint8ClampedArray, i: number) => linearLuma709(LINEAR[data[i * 4]!]!, LINEAR[data[i * 4 + 1]!]!, LINEAR[data[i * 4 + 2]!]!);

/** Where a shadow may be, over a small picture of the photo. One pixel stands for `zoom` of the photo's. */
export interface MayBeShadow { readonly mask: Uint8Array; readonly width: number; readonly height: number; readonly zoom: number }

/** A part of the photo in cells, `columns` by `rows`, each as large as a pixel of that small picture. */
export interface Cells { readonly columns: number; readonly rows: number; readonly w: number; readonly h: number }

/** What is darker in `source`, a small copy of the photo, than the ground round the thing and touches it: its shadow, or something else that is dark. */
export function darkBeside(source: PhotoPixels, cut: CutThing, photoWidth: number): MayBeShadow | null {
  const { data, height, width } = source, zoom = photoWidth / width;
  const core = new Uint8Array(width * height).map((_, i) => {
    const column = i % width, x = Math.floor((column + 0.5) * zoom) - cut.at.x, y = Math.floor(((i - column) / width + 0.5) * zoom) - cut.at.y;
    return x >= 0 && y >= 0 && x < cut.width && y < cut.height && cut.mask[y * cut.width + x]! >= 0.5 ? 255 : 0;
  });
  const found = detectAttachedObjectShadow({ source, core, bound: null, protectedMask: null })?.mask;
  if (!found) return null;
  const edge = dilate(found, width, height, FAINT), near = dilate(found, width, height, GAP), reach = dilate(found, width, height, REACH), thing = dilate(core, width, height, FAINT / 2);
  const closed = erode(near.map((on, i) => Number(on > 0 || core[i]! > 0)), width, height, GAP - FAINT);
  const steps: number[] = [];
  for (let i = 0; i < reach.length; i += 1) if (reach[i] && !thing[i] && i % width >= STEP && i >= STEP * width) {
    const light = lightAt(data, i), change = (other: number) => (thing[other] ? 0 : Math.abs(lightAt(data, other) - light));
    steps.push(Math.max(change(i - STEP), change(i - STEP * width)) / (light + 0.02));
  }
  const plain = (steps.sort((a, b) => a - b)[Math.floor(steps.length * 0.8)] ?? 1) <= PLAIN;
  return { mask: reach.map((on, i) => (found[i] ? FOUND : edge[i] || (near[i] && closed[i]) ? EDGE : plain && on ? ON : 0)), width, height, zoom };
}

/** The mean light of each cell in red, green and blue. */
function lightOf(data: Uint8Array, { columns, h, rows, w }: Cells): Float32Array {
  const sums = new Float32Array(columns * rows * 3), pixels = new Float32Array(columns * rows), column = Int32Array.from({ length: w }, (_, x) => Math.floor((x * columns) / w));
  for (let y = 0, at = 0; y < h; y += 1) for (let x = 0, row = Math.floor((y * rows) / h) * columns; x < w; x += 1, at += 4) {
    const cell = row + column[x]!;
    pixels[cell]! += 1;
    sums[cell * 3]! += LINEAR[data[at]!]!; sums[cell * 3 + 1]! += LINEAR[data[at + 1]!]!; sums[cell * 3 + 2]! += LINEAR[data[at + 2]!]!;
  }
  return sums.map((sum, i) => sum / pixels[Math.floor(i / 3)]!);
}

/** How much of each pixel the place of a shadow covers. Some of it reaches further than was found, so the edge goes over into the photo slowly. */
export function shadePlace(mask: Uint8Array, { columns, h, rows, w }: Cells): Float32Array {
  return enlargeMask(ensureFeatheredAreaMask(Float32Array.from(mask), columns, rows, { featherRadiusPx: FAINT }), columns, rows, w, h);
}

/**
 * The shadow in `dark`: where the photo is the ground that was drawn there, only darker; a dark sofa behind the thing is
 * drawn as dark as it is. `dark`, `thing`, `mask` and `strength` are in cells. `strength` is the share of the light that is
 * taken, and `all` tells whether `dark` was all shadow. `whole` is false for one that is cut off or blotchy: torn it must not
 * go along. Null when there is none.
 */
export function shadowIn(dark: Uint8Array, thing: Uint8Array, before: Uint8Array, drawn: Uint8Array, cells: Cells): { mask: Uint8Array; strength: Float32Array; all: boolean; whole: boolean } | null {
  const { columns, rows } = cells, photo = lightOf(before, cells), ground = lightOf(drawn, cells);
  const smooth = (plane: Float32Array) => ensureFeatheredAreaMask(plane, columns, rows, { featherRadiusPx: SOFT });
  // Read beside the thing, and so carried on under its edge from there.
  const light = (data: Float32Array) => smooth(Float32Array.from(thing, (on, i) => (on ? 0 : linearLuma709(data[i * 3]!, data[i * 3 + 1]!, data[i * 3 + 2]!))));
  const was = light(photo), lit = light(ground), left = was.map((value, i) => (lit[i]! > 0 ? value / lit[i]! : 1));
  const { components, labels } = labelComponents(dark.map((on, i) => Number(on >= EDGE || (on === ON && !thing[i] && left[i]! < LEFT))), columns, rows);
  const seen = components.map(() => ({ darker: 0, ground: [0, 0, 0], light: [] as number[], photo: [0, 0, 0] }));
  for (let i = 0; i < dark.length; i += 1) if (dark[i] === FOUND && !thing[i]) {
    const part = seen[labels[i]! - 1]!;
    part.light.push(lit[i]!);
    if (left[i]! < LIT) part.darker += 1;
    for (let c = 0; c < 3; c += 1) { part.photo[c]! += photo[i * 3 + c]!; part.ground[c]! += ground[i * 3 + c]!; }
  }
  const sure = seen.map((part) => {
    const pixels = part.light.length;
    if (pixels < LEAST) return false;
    const share = part.photo.map((sum, c) => sum / Math.max(1e-6, part.ground[c]!)), sorted = part.light.sort((a, b) => a - b);
    return sorted[Math.floor(pixels * 0.2)]! >= sorted[Math.floor(pixels * 0.8)]! * EVEN
      && part.darker >= pixels * DARKER && Math.max(...share) <= MEAN && Math.max(...share) - Math.min(...share) <= TINT;
  });
  if (!sure.some(Boolean)) return null;
  const whole = Uint8Array.from(labels, (label) => Number(label > 0 && sure[label - 1]!)), mask = dark.includes(ON) ? dilate(whole, columns, rows, FAINT) : whole, edge = smooth(Float32Array.from(mask));
  return { mask, strength: left.map((share, i) => Math.max(0, 1 - share) * edge[i]!), all: dark.every((on, i) => !on || mask[i]! > 0), whole: isWhole(left, mask, thing, columns, rows) };
}

/** Whether the shadow runs out by itself all round, and is no patchwork of what was darker there before. */
function isWhole(left: Float32Array, mask: Uint8Array, thing: Uint8Array, columns: number, rows: number): boolean {
  let ends = 0, cut = 0, changes = 0, cells = 0;
  for (let i = 0; i < mask.length; i += 1) if (mask[i] && !thing[i]) {
    const x = i % columns, y = (i - x) / columns, taken = 1 - left[i]!;
    // The photo's edge cuts it off too, but there it fades.
    if (x === 0 || y === 0 || x === columns - 1 || y === rows - 1) continue;
    if ([i - 1, i + 1, i - columns, i + columns].some((j) => !mask[j] && !thing[j])) { ends += 1; if (Math.abs(taken) > ENDS) cut += 1; }
    if (x >= SOFT && !thing[i - SOFT] && mask[i - SOFT] && y >= SOFT && !thing[i - SOFT * columns] && mask[i - SOFT * columns]) {
      const near = Math.min(x, columns - 1 - x, SOFT), up = Math.min(y, rows - 1 - y, SOFT);
      changes += Math.abs(left[i]! - (left[i - near]! + left[i + near]!) / 2) + Math.abs(left[i]! - (left[i - up * columns]! + left[i + up * columns]!) / 2); cells += 2;
    }
  }
  return cut <= ends * CUT && changes <= cells * BLOTCHY;
}
